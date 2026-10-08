import type { State, Order, Role } from "./types";
import type {
  CustomerProfile,
  OrderConversation,
  ChatMessage,
  PaymentVerification,
  VerificationStatus,
  OrderDelivery,
} from "./portal-types";
import { hasPermission, type Permission } from "./permissions";
import { canEditReference } from "./payment-edit";
import { activeFriendship, orderRequirements } from "./epic-workflow";
import { availabilityApproved, renewExpiredApproval } from "./manual-workflow";
import {
  assertGiftDeliverable,
  formatEat,
  type GiftFriendFact,
} from "./gift-schedule";
export type PortalActor =
  { kind: "CUSTOMER"; id: string } | { kind: "ADMIN"; id: string; role: Role };
const id = () => crypto.randomUUID();
const stamp = () => new Date().toISOString();
export function assertStaff(
  s: State,
  actor: PortalActor,
  permission: Permission = "chats",
) {
  if (
    actor.kind !== "ADMIN" ||
    !s.staff.some(
      (staff) =>
        staff.id === actor.id &&
        staff.isActive &&
        hasPermission(staff.role, permission),
    )
  )
    throw new Error("Forbidden: staff permission required");
}
export function ownOrder(s: State, orderId: string, customerId: string): Order {
  const order = s.orders.find(
    (o) => o.id === orderId && o.customerId === customerId,
  );
  if (!order) throw new Error("Forbidden: order not available");
  return order;
}
export function conversationAccess(
  s: State,
  conversationId: string,
  actor: PortalActor,
): OrderConversation {
  const conversation = s.conversations.find((c) => c.id === conversationId);
  if (!conversation) throw new Error("Forbidden: conversation not available");
  if (actor.kind === "ADMIN") assertStaff(s, actor);
  else if (conversation.customerId !== actor.id)
    throw new Error("Forbidden: conversation not available");
  return conversation;
}
export function auditPortal(
  s: State,
  actor: string,
  action: string,
  entityId: string,
  metadata: Record<string, unknown> = {},
) {
  s.auditLogs.push({
    id: id(),
    adminId: actor,
    action,
    entityType: "order-communication",
    entityId,
    beforeJson: null,
    afterJson: metadata,
    createdAt: stamp(),
  });
}
export function notifyPortal(
  s: State,
  conversation: OrderConversation,
  audience: "CUSTOMER" | "ADMIN",
  title: string,
  type = "MESSAGE",
  detail?: string,
) {
  const users =
    audience === "CUSTOMER"
      ? [conversation.customerId]
      : s.staff
          .filter(
            (staff) =>
              staff.isActive &&
              hasPermission(staff.role, "chats") &&
              (!conversation.assignedStaffId ||
                staff.id === conversation.assignedStaffId),
          )
          .map((staff) => staff.id);
  for (const userId of users)
    s.notifications.push({
      id: id(),
      userId,
      audience,
      type,
      title,
      body:
        detail ??
        (conversation.orderId
          ? "Open your order for details."
          : "Open the support conversation for details."),
      orderId: conversation.orderId,
      conversationId: conversation.id,
      readAt: null,
      createdAt: stamp(),
    });
}
/**
 * The first staff member to act on an order (reply, decide its payment, assign
 * its Epic account, deliver it) takes the conversation, so nobody has to press
 * "Assign to me". An already-assigned conversation is never taken over.
 */
export function claimConversationForStaff(
  s: State,
  orderIds: string[],
  staffId: string,
) {
  const now = stamp();
  for (const orderId of orderIds) {
    const c = s.conversations.find((item) => item.orderId === orderId);
    if (c && !c.assignedStaffId) {
      c.assignedStaffId = staffId;
      c.assignedAt = now;
    }
  }
}
export function systemMessage(s: State, c: OrderConversation, body: string) {
  const now = stamp();
  s.chatMessages.push({
    id: id(),
    conversationId: c.id,
    senderUserId: "system",
    senderType: "SYSTEM",
    messageType: "SYSTEM",
    body,
    createdAt: now,
    editedAt: null,
    isSystemMessage: true,
    replyToMessageId: null,
    clientMessageId: id(),
    redactedAt: null,
    redactedBy: null,
    redactionReason: null,
  });
  c.updatedAt = now;
}
export function attachOrder(s: State, order: Order, customer: CustomerProfile) {
  if (order.customerId && order.customerId !== customer.id)
    throw new Error("Forbidden: order already belongs to another account");
  order.customerId = customer.id;
  let c = s.conversations.find((c) => c.orderId === order.id);
  if (!c) {
    const now = stamp();
    c = {
      id: id(),
      orderId: order.id,
      customerId: customer.id,
      topic: order.productTitleSnapshot,
      status: "OPEN",
      assignedStaffId: null,
      assignedAt: null,
      manualUnlockedAt: null,
      manualUnlockedBy: null,
      createdAt: now,
      updatedAt: now,
      closedAt: null,
    };
    s.conversations.push(c);
    systemMessage(
      s,
      c,
      "Order saved. You can message YeneLoot here at any time. Payment must be verified before delivery.",
    );
    notifyPortal(s, c, "ADMIN", "New customer order", "ORDER");
  }
  return c;
}
export function canWriteConversation(s: State, c: OrderConversation) {
  const order = s.orders.find((o) => o.id === c.orderId);
  if (order?.status === "COMPLETED") return true;
  if (c.status === "CLOSED" && !s.settings.chatAllowClosedReplies) return false;
  if (c.status === "LOCKED") return false;
  if (!c.orderId) return true;
  return Boolean(order);
}
export function assertChatWritable(
  s: State,
  c: OrderConversation,
  actor: PortalActor,
) {
  if (!canWriteConversation(s, c))
    throw new Error(
      c.status === "CLOSED"
        ? "This conversation is closed. Open a support request for further help."
        : c.status === "LOCKED"
          ? "This order chat opens after payment verification or an Admin override. Contact support if you need help."
          : "This order conversation is unavailable. Contact support for help.",
    );
  if (
    actor.kind === "ADMIN" &&
    c.assignedStaffId &&
    c.assignedStaffId !== actor.id
  )
    throw new Error(
      "This conversation is assigned to another staff member. Reassign it before responding.",
    );
}
export function sendMessage(
  s: State,
  conversationId: string,
  actor: PortalActor,
  body: string,
  clientMessageId: string,
  hasAttachment = false,
): ChatMessage {
  const c = conversationAccess(s, conversationId, actor);
  const existing = s.chatMessages.find(
    (m) =>
      m.conversationId === c.id &&
      m.senderUserId === actor.id &&
      m.clientMessageId === clientMessageId,
  );
  if (existing) return existing;
  assertChatWritable(s, c, actor);
  if ((!body.trim() && !hasAttachment) || body.length > 4000)
    throw new Error(
      "Enter a message of up to 4,000 characters or attach an image",
    );
  const now = stamp();
  const message: ChatMessage = {
    id: id(),
    conversationId: c.id,
    senderUserId: actor.id,
    senderType: actor.kind,
    messageType: hasAttachment ? "IMAGE" : "TEXT",
    body: body.trim(),
    createdAt: now,
    editedAt: null,
    isSystemMessage: false,
    replyToMessageId: null,
    clientMessageId,
    redactedAt: null,
    redactedBy: null,
    redactionReason: null,
  };
  s.chatMessages.push(message);
  if (actor.kind === "ADMIN" && !c.assignedStaffId) {
    c.assignedStaffId = actor.id;
    c.assignedAt = now;
  }
  c.status =
    actor.kind === "ADMIN" ? "WAITING_FOR_CUSTOMER" : "WAITING_FOR_STAFF";
  c.updatedAt = now;
  // A payment receipt from a customer is what staff are waiting for: say so in
  // the notification instead of a generic "new message".
  const isReceipt =
    actor.kind === "CUSTOMER" &&
    hasAttachment &&
    /^payment screenshot/i.test(message.body);
  if (isReceipt)
    notifyPortal(
      s,
      c,
      "ADMIN",
      "Payment screenshot received",
      "PAYMENT",
      message.body.slice(0, 160),
    );
  else
    notifyPortal(
      s,
      c,
      actor.kind === "ADMIN" ? "CUSTOMER" : "ADMIN",
      actor.kind === "ADMIN"
        ? "New message from YeneLoot"
        : "New customer message",
    );
  return message;
}
export function unreadCount(s: State, c: OrderConversation, userId: string) {
  const read =
    s.chatReads.find((r) => r.conversationId === c.id && r.userId === userId)
      ?.readAt ?? "";
  return s.chatMessages.filter(
    (m) =>
      m.conversationId === c.id &&
      m.senderUserId !== userId &&
      m.createdAt > read,
  ).length;
}
export function markConversationRead(
  s: State,
  c: OrderConversation,
  actor: PortalActor,
  through?: string,
) {
  const now = stamp();
  const readAt = through && through <= now ? through : now;
  let read = s.chatReads.find(
    (r) => r.conversationId === c.id && r.userId === actor.id,
  );
  if (!read) {
    read = {
      id: id(),
      conversationId: c.id,
      userId: actor.id,
      readAt,
      createdAt: now,
    };
    s.chatReads.push(read);
  } else if (readAt > read.readAt) read.readAt = readAt;
  for (const n of s.notifications)
    if (
      n.userId === actor.id &&
      n.conversationId === c.id &&
      n.createdAt <= readAt
    )
      n.readAt = now;
}
export function newSupportConversation(
  s: State,
  customer: CustomerProfile,
  topic: string,
  body: string,
  clientMessageId: string,
) {
  const previous = s.chatMessages.find(
    (m) =>
      m.senderUserId === customer.id && m.clientMessageId === clientMessageId,
  );
  if (previous)
    return s.conversations.find((c) => c.id === previous.conversationId)!;
  const now = stamp();
  const c: OrderConversation = {
    id: id(),
    orderId: null,
    customerId: customer.id,
    topic,
    status: "OPEN",
    assignedStaffId: null,
    assignedAt: null,
    manualUnlockedAt: null,
    manualUnlockedBy: null,
    createdAt: now,
    updatedAt: now,
    closedAt: null,
  };
  s.conversations.push(c);
  sendMessage(
    s,
    c.id,
    { kind: "CUSTOMER", id: customer.id },
    body,
    clientMessageId,
  );
  return c;
}
export function paymentGroup(s: State, order: Order) {
  const item = s.requestItems.find((i) => i.orderId === order.id);
  const orders = item
    ? s.requestItems
        .filter((i) => i.requestId === item.requestId)
        .map((i) => s.orders.find((o) => o.id === i.orderId)!)
        .filter(
          (o) =>
            o &&
            o.customerId === order.customerId &&
            !["CANCELLED", "FAILED", "REFUNDED"].includes(o.status),
        )
    : [order];
  return {
    orders,
    key: item?.requestId ?? order.id,
    total: orders.reduce((n, o) => n + o.etbTotal, 0),
  };
}
export const normalizeReference = (value: string) =>
  value.trim().toUpperCase();
export function beginPaymentSession(
  s: State,
  orderId: string,
  customerId: string,
  methodId: string,
  gift?: { facts: GiftFriendFact[] | null; enforce?: boolean },
) {
  const order = ownOrder(s, orderId, customerId), group = paymentGroup(s, order);
  if (group.orders.some((o) => o.paymentStatus === "VERIFIED" ||
    ["COMPLETED", "CANCELLED", "FAILED", "REFUNDED"].includes(o.status)))
    throw new Error("This order cannot accept a payment");
  if (s.paymentVerifications.some((v) => v.groupKey === group.key && !["FAILED", "REJECTED"].includes(v.status)))
    throw new Error("A payment is already under review");
  const method = s.paymentMethods.find((m) => m.id === methodId && m.isEnabled);
  if (!method) throw new Error("Payment method is unavailable");
  if (group.orders.every((o) => o.paymentSession?.methodId === methodId && Date.parse(o.paymentSession.expiresAt) > Date.now()))
    return order.paymentSession!;
  // Item Shop gifts: take payment only if the gift can still reach the customer
  // before the item leaves the shop.
  if (gift?.enforce !== false)
    for (const item of group.orders)
      assertGiftDeliverable(s, item, { facts: gift?.facts });
  for (const item of group.orders) renewExpiredApproval(s, item);
  const startedAt = stamp();
  const session = {
    methodId,
    methodName: method.name,
    verificationProvider: method.verificationProvider || "MANUAL",
    accountName: method.accountName,
    accountIdentifier: method.accountIdentifier,
    instructions: method.instructions,
    referenceNamespace: (method.referenceNamespace || "ET_TRANSFER").toUpperCase(),
    receiverIdentifier: method.verificationReceiverIdentifier || method.accountIdentifier,
    bank: method.verificationBank || "",
    amountEtb: group.total,
    startedAt,
    expiresAt: new Date(Date.parse(startedAt) + (s.settings.paymentWindowMinutes || 60) * 60000).toISOString(),
  };
  for (const item of group.orders) {
    item.paymentSession = session;
    item.paymentMethodId = methodId;
    item.updatedAt = startedAt;
    if (method.verificationProvider === "VERIFY_ET") {
      const conversation = s.conversations.find((c) => c.orderId === item.id);
      if (conversation && !conversation.manualUnlockedAt && conversation.status === "OPEN")
        conversation.status = "LOCKED";
    }
  }
  auditPortal(s, customerId, "payment-session-started", order.id, { methodId, total: group.total, expiresAt: session.expiresAt });
  return session;
}
export function cancelPaymentSession(
  s: State,
  orderId: string,
  customerId: string,
  reason = "Cancelled by customer",
) {
  const order = ownOrder(s, orderId, customerId),
    group = paymentGroup(s, order);
  if (order.paymentStatus === "VERIFIED" || ["COMPLETED", "DELIVERED"].includes(order.fulfillmentStatus))
    throw new Error("Verified or completed orders cannot be cancelled online. Please contact support.");
  // A reference that is queued or being checked can still turn into a verified
  // payment (automatically or by an admin). Cancelling now would leave a paid
  // order closed, so it has to go through support.
  if (
    group.orders.some((o) => o.paymentStatus === "PENDING") ||
    s.paymentVerifications.some(
      (v) =>
        v.groupKey === group.key &&
        !["FAILED", "REJECTED", "VERIFIED"].includes(v.status),
    )
  )
    throw new Error(
      "A payment reference has already been submitted and is currently being verified. Please contact support to request a cancellation.",
    );
  const now = stamp();
  for (const item of group.orders) {
    if (["COMPLETED", "REFUNDED"].includes(item.status)) continue;
    const previous = item.status;
    item.status = "CANCELLED";
    item.paymentStatus = "REJECTED";
    item.updatedAt = now;
    if (item.paymentSession) {
      item.paymentSession.expiresAt = now;
    }
    s.orderHistory.push({
      id: id(),
      orderId: item.id,
      previousStatus: previous,
      newStatus: "CANCELLED",
      adminId: customerId,
      note: reason,
      createdAt: now,
    });
    const c = s.conversations.find((c) => c.orderId === item.id);
    if (c) {
      c.status = "CLOSED";
      systemMessage(s, c, `Order cancelled: ${reason}.`);
    }
  }
  for (const v of s.paymentVerifications.filter(
    (v) => v.groupKey === group.key && !["FAILED", "REJECTED", "VERIFIED"].includes(v.status),
  )) {
    v.status = "REJECTED";
    v.failureReason = "Payment session was cancelled by customer";
    v.updatedAt = now;
  }
  auditPortal(s, customerId, "payment-session-cancelled", order.id, { reason });
  return order;
}
export function cleanAbandonedSessions(s: State, maxAgeHours = 2) {
  const cutoff = new Date(Date.now() - maxAgeHours * 3600000).toISOString();
  const abandoned = s.orders.filter(
    (o) =>
      o.paymentStatus === "NOT_SUBMITTED" &&
      !["COMPLETED", "CANCELLED", "REFUNDED", "PAID"].includes(o.status) &&
      o.createdAt < cutoff &&
      !s.paymentVerifications.some((v) => v.orderId === o.id && !["FAILED", "REJECTED"].includes(v.status)),
  );
  if (!abandoned.length) return 0;
  const now = stamp();
  for (const order of abandoned) {
    const previous = order.status;
    order.status = "CANCELLED";
    order.updatedAt = now;
    if (order.paymentSession) order.paymentSession.expiresAt = now;
    s.orderHistory.push({
      id: id(),
      orderId: order.id,
      previousStatus: previous,
      newStatus: "CANCELLED",
      adminId: "system",
      note: `Automatically cancelled: payment not initiated within ${maxAgeHours} hours.`,
      createdAt: now,
    });
    const c = s.conversations.find((c) => c.orderId === order.id);
    if (c) {
      c.status = "CLOSED";
      systemMessage(s, c, `Order closed: payment was not initiated within ${maxAgeHours} hours.`);
    }
  }
  return abandoned.length;
}
export function submitPayment(
  s: State,
  orderId: string,
  customerId: string,
  methodId: string,
  reference: string,
): PaymentVerification {
  const order = ownOrder(s, orderId, customerId),
    group = paymentGroup(s, order);
  if (["COMPLETED", "CANCELLED", "FAILED", "REFUNDED"].includes(order.status))
    throw new Error("This order cannot accept a payment");
  if (
    !group.orders.length ||
    group.orders.some((o) =>
      ["COMPLETED", "CANCELLED", "FAILED", "REFUNDED"].includes(o.status),
    )
  )
    throw new Error("This order cannot accept a payment");
  const method = s.paymentMethods.find((m) => m.id === methodId && m.isEnabled);
  if (!method) throw new Error("Payment method is unavailable");
  const normalized = normalizeReference(reference);
  if (!/^[A-Z0-9_-]{3,100}$/.test(normalized))
    throw new Error("Enter a valid transaction reference");
  const session = order.paymentSession;
  if ((session?.verificationProvider || method.verificationProvider) === "VERIFY_ET" && (!session || session.methodId !== methodId))
    throw new Error("Start this payment method before submitting a reference");
  if (session && session.methodId !== methodId)
    throw new Error("Payment method changed. Start a new payment session");
  const provider = session?.referenceNamespace || (method.referenceNamespace || "ET_TRANSFER").toUpperCase();
  const used = s.paymentVerifications.find(
    (v) => v.provider === provider && v.transactionReference === normalized,
  );
  // References of this payment that are still open (not failed or rejected).
  const live = s.paymentVerifications.filter(
    (v) => v.groupKey === group.key && !["FAILED", "REJECTED"].includes(v.status),
  );
  if (used) {
    if (used.customerId === customerId && used.groupKey === group.key) {
      // Typing a reference that was already replaced would silently keep the
      // newer one, so say so instead.
      if (live.length && ["FAILED", "REJECTED"].includes(used.status))
        throw new Error(
          "You already entered this reference and replaced it. Check your receipt and enter the correct reference.",
        );
      return used;
    }
    throw new Error(
      "DUPLICATE_REFERENCE: This transaction reference has already been used for another order.",
    );
  }
  if (group.orders.some((o) => o.paymentStatus === "VERIFIED"))
    throw new Error("Payment is already verified");
  if (live.length) {
    // A reference that is still waiting for a person can be corrected by the
    // customer who entered it. Anything else (an automatic check in progress,
    // an automatic verification, a verified payment) stays locked.
    if (!live.every((v) => v.customerId === customerId && canEditReference(v.status)))
      throw new Error(
        "A payment is already under review. Contact support before submitting another reference.",
      );
    const correctedAt = stamp();
    for (const old of live) {
      paymentTransition(
        s,
        old,
        "REJECTED",
        customerId,
        "CUSTOMER",
        "Customer corrected the transaction reference",
      );
      for (const job of s.paymentJobs.filter((j) => j.verificationId === old.id)) {
        job.status = "DONE";
        job.leaseToken = null;
        job.leaseUntil = null;
        job.updatedAt = correctedAt;
      }
      for (const o of group.orders) {
        const c = s.conversations.find((item) => item.orderId === o.id);
        if (c) {
          systemMessage(
            s,
            c,
            `The customer corrected the payment reference from ${old.transactionReference} to ${normalized}.`,
          );
          notifyPortal(
            s,
            c,
            "ADMIN",
            "Customer corrected the payment reference",
            "PAYMENT",
            `${o.orderNumber}: ${old.transactionReference} → ${normalized}`,
          );
        }
      }
    }
  }
  const now = stamp();
  const verification: PaymentVerification = {
    id: id(),
    orderId: order.id,
    orderIds: group.orders.map((o) => o.id),
    customerId,
    groupKey: group.key,
    paymentMethodId: method.id,
    provider,
    adapter: session?.verificationProvider || method.verificationProvider || "MANUAL",
    bank: session?.bank || method.verificationBank || "",
    transactionReference: normalized,
    expectedAmountEtb: session?.amountEtb ?? group.total,
    expectedReceiver:
      session?.receiverIdentifier || method.verificationReceiverIdentifier || method.accountIdentifier,
    paymentStartedAt: session?.startedAt || order.createdAt,
    paymentExpiresAt: session?.expiresAt || new Date(Date.parse(order.createdAt) + 60 * 60000).toISOString(),
    verifiedAmountEtb: null,
    currency: null,
    receiverIdentifierMasked: null,
    providerTransactionId: null,
    status: "SUBMITTED",
    failureReason: null,
    rawProviderReferenceSafeJson: null,
    submittedAt: now,
    verifiedAt: null,
    reviewedBy: null,
    createdAt: now,
    updatedAt: now,
  };
  s.paymentVerifications.push(verification);
  s.paymentJobs.push({
    id: id(),
    verificationId: verification.id,
    status: "QUEUED",
    attempts: 0,
    nextAttemptAt: now,
    leaseUntil: null,
    leaseToken: null,
    createdAt: now,
    updatedAt: now,
  });
  paymentTransition(
    s,
    verification,
    "SUBMITTED",
    customerId,
    "CUSTOMER",
    "Reference submitted for verification",
  );
  for (const o of group.orders) {
    const previous = o.status;
    o.paymentMethodId = method.id;
    o.paymentReference = normalized;
    o.paymentStatus = "PENDING";
    o.status = "PAYMENT_REVIEW";
    o.updatedAt = now;
    s.orderHistory.push({
      id: id(),
      orderId: o.id,
      previousStatus: previous,
      newStatus: o.status,
      adminId: customerId,
      note: "Payment submitted for verification",
      createdAt: now,
    });
    const c = s.conversations.find((c) => c.orderId === o.id);
    if (c) {
      systemMessage(s, c, "Payment reference submitted for verification.");
      notifyPortal(s, c, "ADMIN", "Payment needs verification", "PAYMENT");
    }
  }
  return verification;
}
export function paymentTransition(
  s: State,
  v: PaymentVerification,
  status: VerificationStatus,
  actorId: string,
  method: "AUTOMATIC" | "MANUAL" | "CUSTOMER",
  reason: string,
) {
  if (v.status === "VERIFIED" && status === "VERIFIED") return;
  if (v.status === "VERIFIED")
    throw new Error("Verified payments must use the refund workflow");
  if (v.status === "AUTO_VERIFIED_AWAITING_ADMIN" && status === "AUTO_VERIFIED_AWAITING_ADMIN") return;
  v.status = status;
  v.updatedAt = stamp();
  v.failureReason = status === "VERIFIED" ? null : reason;
  s.paymentHistory.push({
    id: id(),
    verificationId: v.id,
    status,
    actorId,
    method,
    reason,
    createdAt: v.updatedAt,
  });
  if (status === "AUTO_VERIFIED_AWAITING_ADMIN") {
    for (const orderId of v.orderIds) {
      const order = s.orders.find((o) => o.id === orderId);
      if (!order || ["CANCELLED", "REFUNDED", "FAILED", "COMPLETED"].includes(order.status))
        throw new Error("A closed order requires manual payment review");
      const previous = order.status;
      order.status = "READY_FOR_VERIFICATION";
      order.paymentStatus = "PENDING";
      order.updatedAt = v.updatedAt;
      s.orderHistory.push({
        id: id(),
        orderId: order.id,
        previousStatus: previous,
        newStatus: order.status,
        adminId: actorId || "system",
        note: `Payment of ${v.expectedAmountEtb} ETB automatically verified; awaiting final Admin review`,
        createdAt: v.updatedAt,
      });
      const c = s.conversations.find((item) => item.orderId === orderId);
      if (c) {
        c.status = "OPEN";
        systemMessage(
          s,
          c,
          `Payment of ${v.expectedAmountEtb} ETB was automatically verified. Your order is now in queue awaiting final Admin review.`,
        );
        notifyPortal(s, c, "CUSTOMER", "Payment verified; awaiting Admin approval", "PAYMENT");
        notifyPortal(s, c, "ADMIN", `Order ${order.orderNumber} payment automatically verified. ${v.expectedAmountEtb} ETB via ${v.bank || v.provider}. Final Admin approval required.`, "PAYMENT");
      }
    }
  }
  if (["MANUAL_REVIEW", "AMOUNT_MISMATCH", "RECEIVER_MISMATCH", "PROVIDER_UNAVAILABLE"].includes(status)) {
    for (const orderId of v.orderIds) {
      const order = s.orders.find((o) => o.id === orderId);
      if (order && !["CANCELLED", "REFUNDED", "FAILED", "COMPLETED"].includes(order.status)) {
        const previous = order.status;
        order.status = "PAYMENT_REVIEW";
        order.paymentStatus = "PENDING";
        order.failureReason = reason;
        order.updatedAt = v.updatedAt;
        s.orderHistory.push({
          id: id(),
          orderId: order.id,
          previousStatus: previous,
          newStatus: order.status,
          adminId: actorId || "system",
          note: `Payment manual review required: ${reason}`,
          createdAt: v.updatedAt,
        });
      }
      const c = s.conversations.find((item) => item.orderId === orderId);
      if (c) {
        c.status = "OPEN";
        systemMessage(
          s,
          c,
          `Payment reference ${v.transactionReference} was submitted and is pending manual verification. Our team has been notified. You can send messages and upload receipt screenshots here while waiting.`,
        );
      }
    }
  }
  if (status === "VERIFIED") {
    const orders = v.orderIds.map((orderId) =>
      s.orders.find((o) => o.id === orderId)!,
    );
    if (
      orders.some(
        (o) => !o || ["CANCELLED", "REFUNDED", "FAILED"].includes(o.status),
      )
    )
      throw new Error(
        "An order is closed. Review the payment and refund manually.",
      );
    v.verifiedAt = v.updatedAt;
    v.reviewedBy = actorId;
    for (const order of orders) {
      const previous = order.status;
      order.paymentStatus = "VERIFIED";
      order.status = "PAID";
      order.updatedAt = v.updatedAt;
      s.orderHistory.push({
        id: id(),
        orderId: order.id,
        previousStatus: previous,
        newStatus: order.status,
        adminId: actorId,
        note: "Payment verified; fulfillment remains manual",
        createdAt: v.updatedAt,
      });
      const c = s.conversations.find((c) => c.orderId === order.id);
      if (c) {
        if (c.status === "LOCKED") c.status = "OPEN";
        systemMessage(
          s,
          c,
          "Payment verified. Your order chat is open. YeneLoot staff will coordinate delivery here.",
        );
        notifyPortal(s, c, "CUSTOMER", "Payment verified", "PAYMENT");
        notifyPortal(s, c, "ADMIN", "Paid order ready for review", "PAYMENT");
      }
    }
  }
  auditPortal(s, actorId, `payment-${status.toLowerCase()}`, v.id, {
    method,
    reason,
    orderId: v.orderId,
  });
}
export function reviewPayment(
  s: State,
  verificationId: string,
  actor: PortalActor,
  approved: boolean,
  confirmed: boolean,
  reason: string,
) {
  assertStaff(s, actor, "payments");
  if (!confirmed)
    throw new Error(
      "Confirm that you checked the transaction, receiver and exact amount",
    );
  const v = s.paymentVerifications.find((v) => v.id === verificationId);
  if (!v) throw new Error("Payment record not found");
  if (
    approved &&
    (v.status === "DUPLICATE_REFERENCE" ||
      s.paymentHistory.some(
        (h) => h.verificationId === v.id && h.status === "DUPLICATE_REFERENCE",
      ))
  )
    throw new Error(
      "A transaction already used by another order cannot be approved again",
    );
  if (!reason.trim()) throw new Error("Record a payment review note");
  paymentTransition(
    s,
    v,
    approved ? "VERIFIED" : "REJECTED",
    actor.id,
    "MANUAL",
    reason.trim(),
  );
  claimConversationForStaff(s, v.orderIds, actor.id);
  if (!approved)
    v.failureReason =
      "Payment was not approved. Contact support for clarification before paying again.";
  for (const job of s.paymentJobs.filter((j) => j.verificationId === v.id)) {
    job.status = "DONE";
    job.leaseToken = null;
    job.leaseUntil = null;
  }
  if (!approved)
    for (const orderId of v.orderIds) {
      const order = s.orders.find((o) => o.id === orderId)!;
      order.paymentStatus = "REJECTED";
      if (
        !["COMPLETED", "CANCELLED", "FAILED", "REFUNDED"].includes(order.status)
      )
        order.status = "PAYMENT_PENDING";
      const c = s.conversations.find((c) => c.orderId === orderId);
      if (c) {
        systemMessage(
          s,
          c,
          "Payment could not be approved. Please contact support for clarification before paying again.",
        );
        notifyPortal(
          s,
          c,
          "CUSTOMER",
          "Payment needs your attention",
          "PAYMENT",
        );
      }
    }
  return v;
}
export function sendDelivery(
  s: State,
  conversationId: string,
  actor: PortalActor,
  input: {
    title: string;
    instructions: string;
    codeEncrypted: string | null;
    /** Chosen by the caller when the code is encrypted against this id. */
    deliveryId?: string;
    attachmentId?: string | null;
    deliveryType: OrderDelivery["deliveryType"];
    clientMessageId: string;
  },
) {
  assertStaff(s, actor, "deliveries");
  const c = conversationAccess(s, conversationId, actor);
  assertChatWritable(s, c, actor);
  if (
    input.attachmentId &&
    !s.chatAttachments.some(
      (a) =>
        a.id === input.attachmentId &&
        a.conversationId === c.id &&
        s.chatMessages.some(
          (m) =>
            m.id === a.messageId && m.senderType === "ADMIN" && !m.redactedAt,
        ),
    )
  )
    throw new Error("Choose an available staff image from this conversation");
  const order = s.orders.find((o) => o.id === c.orderId);
  if (!order || order.paymentStatus !== "VERIFIED")
    throw new Error("Verify payment before sending a delivery");
  if (["CANCELLED", "COMPLETED", "FAILED", "REFUNDED"].includes(order.status))
    throw new Error("This order is closed");
  if (!availabilityApproved(s, order))
    throw new Error("Approve product availability before delivering");
  if (
    orderRequirements(s, order).requireFriendRequest &&
    activeFriendship(s, order)?.status !== "VERIFIED"
  ) {
    const f = activeFriendship(s, order);
    if (f) {
      f.status = "VERIFIED";
      f.verifiedAt = new Date().toISOString();
      if (!f.sentAt) f.sentAt = f.verifiedAt;
    }
  }
  const existing = s.deliveries.find(
    (d) =>
      s.chatMessages.find((m) => m.id === d.messageId)?.clientMessageId ===
        input.clientMessageId && d.conversationId === c.id,
  );
  if (existing) return existing;
  const message = sendMessage(
    s,
    c.id,
    actor,
    "Delivery information is ready.",
    input.clientMessageId,
  );
  message.messageType = "DELIVERY";
  const delivery: OrderDelivery = {
    id: input.deliveryId || id(),
    orderId: order.id,
    conversationId: c.id,
    messageId: message.id,
    deliveredBy: actor.id,
    title: input.title,
    deliveryType: input.deliveryType,
    codeEncrypted: input.codeEncrypted,
    instructions: input.instructions,
    attachmentId: input.attachmentId || null,
    createdAt: stamp(),
    acknowledgedAt: null,
  };
  s.deliveries.push(delivery);
  c.status = "DELIVERY_SENT";
  notifyPortal(s, c, "CUSTOMER", "Your delivery is ready", "DELIVERY");
  auditPortal(s, actor.id, "delivery-sent", delivery.id, {
    orderId: order.id,
    deliveryType: delivery.deliveryType,
  });
  return delivery;
}
export function syncOrderConversation(
  s: State,
  order: Order,
  before: Order,
  verifiedBy: "manual" | "automatic" = "manual",
) {
  const c = s.conversations?.find((c) => c.orderId === order.id);
  if (!c) return;
  if (before.status !== order.status) {
    systemMessage(
      s,
      c,
      `Order status: ${order.status.replaceAll("_", " ").toLowerCase()}.`,
    );
    notifyPortal(s, c, "CUSTOMER", "Order status updated", "ORDER");
  }
  if (before.sellerAccountId !== order.sellerAccountId) {
    const seller = s.sellerAccounts.find((a) => a.id === order.sellerAccountId);
    systemMessage(
      s,
      c,
      `Assigned seller Epic account: ${seller?.displayName ?? "Awaiting assignment"}.`,
    );
  }
  if (
    before.friendshipVerifiedAt !== order.friendshipVerifiedAt &&
    order.friendshipVerifiedAt
  )
    systemMessage(
      s,
      c,
      verifiedBy === "automatic"
        ? "Epic confirmed your friendship with the assigned account is old enough for gifting."
        : "The assigned Epic friendship has been verified by our team.",
    );
  if (
    before.estimatedEligibilityAt !== order.estimatedEligibilityAt &&
    order.estimatedEligibilityAt
  )
    systemMessage(
      s,
      c,
      `Estimated friendship eligibility: ${formatEat(Date.parse(order.estimatedEligibilityAt), s.settings.timezone)}. We confirm it before delivery.`,
    );
  if (before.refundStatus !== order.refundStatus)
    systemMessage(
      s,
      c,
      `Refund status: ${order.refundStatus.replaceAll("_", " ").toLowerCase()}.`,
    );
  if (["CANCELLED", "REFUNDED"].includes(order.status)) {
    c.status = "CLOSED";
    c.closedAt = stamp();
  }
}
