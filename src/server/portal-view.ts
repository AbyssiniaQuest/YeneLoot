import "server-only";
import type { State, Order } from "@/lib/types";
import type { OrderConversation } from "@/lib/portal-types";
import {
  conversationAccess,
  canWriteConversation,
  unreadCount,
  paymentGroup,
  type PortalActor,
} from "@/lib/portal-workflow";
import { activeFriendship, orderRequirements } from "@/lib/epic-workflow";
import { giftOrderNotice } from "@/lib/gift-delivery";
export function safeOrder(order: Order) {
  return {
    id: order.id,
    orderNumber: order.orderNumber,
    productTitle: order.productTitleSnapshot,
    productImage: order.productImageSnapshot,
    orderType: order.orderType,
    total: order.etbTotal,
    status: order.status,
    paymentStatus: order.paymentStatus,
    fulfillmentStatus: order.fulfillmentStatus,
    epicUsername: order.epicUsername,
    createdAt: order.createdAt,
    customerId: order.customerId,
    customerRegion: order.customerRegion,
  };
}
export function conversationView(
  s: State,
  c: OrderConversation,
  actor: PortalActor,
  before?: string,
) {
  conversationAccess(s, c.id, actor);
  const all = s.chatMessages
    .filter((m) => m.conversationId === c.id)
    .sort(
      (a, b) =>
        a.createdAt.localeCompare(b.createdAt) || a.id.localeCompare(b.id),
    );
  const end = before ? all.findIndex((m) => m.id === before) : all.length;
  const page = all.slice(Math.max(0, end - 100), Math.max(0, end));
  const order = s.orders.find((o) => o.id === c.orderId),
    customer = s.customerProfiles.find((p) => p.id === c.customerId);
  const otherReads = s.chatReads.filter(
    (r) => r.conversationId === c.id && r.userId !== actor.id,
  );
  const maxOtherReadAt = otherReads.reduce(
    (max, r) => (r.readAt > max ? r.readAt : max),
    "",
  );

  const rawList =
    actor.kind === "CUSTOMER"
      ? s.conversations.filter((conv) => conv.customerId === actor.id)
      : s.conversations.slice().sort((a, b) => b.updatedAt.localeCompare(a.updatedAt)).slice(0, 40);

  const sidebarChats = rawList
    .map((conv) => {
      const convOrder = s.orders.find((o) => o.id === conv.orderId);
      const convMessages = s.chatMessages
        .filter((m) => m.conversationId === conv.id)
        .sort((a, b) => a.createdAt.localeCompare(b.createdAt));
      const lastMsg = convMessages.at(-1);
      const lastAttachment = lastMsg
        ? s.chatAttachments.find((a) => a.messageId === lastMsg.id)
        : null;
      const unread = unreadCount(s, conv, actor.id);
      return {
        conversationId: conv.id,
        orderId: conv.orderId ?? null,
        orderNumber: convOrder
          ? convOrder.orderNumber
          : conv.orderId
            ? `#YL-${conv.orderId.slice(0, 7)}`
            : "Support",
        // Staff find a customer by their unique username; customers do not need it.
        customerUsername:
          actor.kind === "ADMIN"
            ? (s.customerProfiles.find((p) => p.id === conv.customerId)
                ?.username ?? null)
            : null,
        productTitle: convOrder?.productTitleSnapshot || conv.topic,
        productImage: convOrder?.productImageSnapshot || null,
        status: convOrder ? convOrder.status : conv.status,
        paymentStatus: convOrder ? convOrder.paymentStatus : null,
        fulfillmentStatus: convOrder ? convOrder.fulfillmentStatus : null,
        lastMessageText: lastMsg
          ? lastMsg.redactedAt
            ? "Message redacted"
            : lastMsg.body || (lastAttachment ? lastAttachment.originalFilename : "Attachment")
          : "No messages yet",
        lastMessageAt: lastMsg ? lastMsg.createdAt : conv.createdAt,
        unread,
        href:
          actor.kind === "ADMIN"
            ? `/admin/chats/${conv.id}`
            : conv.orderId
              ? `/account/orders/${conv.orderId}`
              : `/account/chats/${conv.id}`,
        isActive: conv.id === c.id,
      };
    })
    .sort((a, b) => b.lastMessageAt.localeCompare(a.lastMessageAt));

  return {
    conversation: c,
    actor: { id: actor.id, kind: actor.kind },
    canModerate:
      actor.kind === "ADMIN" && ["ADMIN", "SUPER_ADMIN"].includes(actor.role),
    canWrite: canWriteConversation(s, c),
    customer: {
      username: customer?.username || "Customer",
      displayName: customer?.displayName || "",
    },
    assignedStaffName:
      s.staff.find((staff) => staff.id === c.assignedStaffId)?.displayName ||
      null,
    supportTelegramUsername:
      s.settings.supportTelegramUsername ||
      s.contactMethods.find((cm) => cm.type === "TELEGRAM" && cm.isEnabled)?.value ||
      "",
    supportDiscordUsername:
      s.settings.supportDiscordUsername ||
      s.contactMethods.find((cm) => cm.type === "DISCORD" && cm.isEnabled)?.value ||
      "",
    order: order ? safeOrder(order) : null,
    // Staff only: the Epic bot assigned to this order, used by the quick replies.
    botName:
      actor.kind === "ADMIN" && order?.sellerAccountId
        ? (s.sellerAccounts.find((a) => a.id === order.sellerAccountId)
            ?.displayName ?? null)
        : null,
    friendship: order ? (activeFriendship(s, order) ?? null) : null,
    requirements: order ? orderRequirements(s, order) : null,
    sidebarChats,
    messages: page.map((m) => ({
      ...m,
      isRead:
        !m.isSystemMessage &&
        Boolean(maxOtherReadAt && m.createdAt <= maxOtherReadAt),
      body: m.redactedAt ? "Message redacted by YeneLoot" : m.body,
      senderName:
        m.senderType === "SYSTEM"
          ? "Order update"
          : m.senderType === "ADMIN"
            ? s.staff.find((staff) => staff.id === m.senderUserId)
                ?.displayName || "YeneLoot"
            : customer?.displayName || customer?.username || "Customer",
      attachments: m.redactedAt
        ? []
        : s.chatAttachments
            .filter((a) => a.messageId === m.id)
            .map((a) => ({
              id: a.id,
              filename: a.originalFilename,
              sizeBytes: a.sizeBytes,
              url: `/api/conversations/${c.id}/attachments/${a.id}${actor.kind === "ADMIN" ? "?staff=1" : ""}`,
            })),
      delivery: m.redactedAt
        ? null
        : (s.deliveries
            .filter((d) => d.messageId === m.id)
            .map((d) => ({
              id: d.id,
              title: d.title,
              instructions: d.instructions,
              deliveryType: d.deliveryType,
              hasCode: Boolean(d.codeEncrypted),
              imageUrl: d.attachmentId
                ? `/api/conversations/${c.id}/attachments/${d.attachmentId}${actor.kind === "ADMIN" ? "?staff=1" : ""}`
                : null,
              acknowledgedAt: d.acknowledgedAt,
            }))[0] ?? null),
    })),
    hasMore: end > 100,
    oldestId: page[0]?.id ?? null,
    latestAt: all.at(-1)?.createdAt ?? c.createdAt,
    unread: unreadCount(s, c, actor.id),
  };
}
export type ConversationView = ReturnType<typeof conversationView>;
export function paymentView(s: State, order: Order) {
  const group = paymentGroup(s, order);
  const records = s.paymentVerifications
    .filter((v) => v.groupKey === group.key)
    .sort((a, b) => b.createdAt.localeCompare(a.createdAt));
  return {
    order: safeOrder(order),
    items: group.orders.map(safeOrder),
    // One delivery sentence per Item Shop gift: when it can arrive, or why it can't.
    deliveryNotices: group.orders.flatMap((o) => {
      const notice = giftOrderNotice(s, o);
      return notice
        ? [{ orderId: o.id, productTitle: o.productTitleSnapshot, ...notice }]
        : [];
    }),
    total: group.total,
    paymentSession: order.paymentSession ?? null,
    sessionExpired: Boolean(order.paymentSession && Date.parse(order.paymentSession.expiresAt) <= Date.now()),
    methods: s.paymentMethods
      .filter((m) => m.isEnabled || m.id === order.paymentSession?.methodId)
      .sort((a, b) => a.sortOrder - b.sortOrder)
      .map((m) => ({
        id: m.id,
        name: m.name,
        accountName: m.accountName,
        accountIdentifier: m.accountIdentifier,
        instructions: m.instructions,
      })),
    verification: records[0]
      ? {
          id: records[0].id,
          status: records[0].status,
          reference: records[0].transactionReference,
          reason: records[0].adapter === "VERIFY_ET"
            ? records[0].status === "AUTO_VERIFIED_AWAITING_ADMIN"
              ? "Payment verified. Waiting for Admin approval."
              : records[0].status === "PROVIDER_UNAVAILABLE"
                ? "Automatic verification is temporarily unavailable. Your submission has been saved for review."
                : records[0].status === "VERIFYING"
                  ? "Checking your payment..."
                  : records[0].status === "DUPLICATE_REFERENCE"
                    ? "This transaction reference has already been used."
                    : records[0].failureReason?.includes("outside this payment session") || records[0].failureReason?.includes("time")
                      ? "This transaction could not be automatically matched to this order. It will require review."
                      : "We received your payment information and it requires manual review."
            : records[0].failureReason,
          submittedAt: records[0].submittedAt,
          verifiedAt: records[0].verifiedAt,
        }
      : null,
    conversationId: s.conversations.find((c) => c.orderId === order.id)?.id,
    // Whether the order chat accepts messages right now (it is closed while a
    // payment is being checked automatically).
    chatOpen: (() => {
      const c = s.conversations.find((item) => item.orderId === order.id);
      return Boolean(c && canWriteConversation(s, c));
    })(),
    linkedIdentities: s.gamingIdentities
      .filter((i) => group.orders.some((o) => o.id === i.orderId))
      .map((i) => ({
        orderId: i.orderId,
        platform: i.customPlatformName || i.platformNameSnapshot,
        username: i.username,
        isPrimary: i.isPrimary,
      })),
    sessionDurationMinutes: s.settings.paymentWindowMinutes || 60,
  };
}
export type PaymentView = ReturnType<typeof paymentView>;
