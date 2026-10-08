import {
  approveAvailability,
  approvalFor,
  rememberFriendship,
  matchingRelationships,
  reuseFriendship,
} from "./manual-workflow";
import {
  productRequirements,
  allowedIdentity,
  suggestSellerEpicAccount,
  assignSeller,
  recordFriendship,
  verifyFriendship,
  activeFriendship,
  orderRequirements,
  addAdminNote,
  ITEM_LEFT_NOTE,
} from "./epic-workflow";
import {
  activeSaleEndsAtMs,
  giftPlanMessage,
  giftWaitHours,
  itemAvailability,
  planGiftDelivery,
  type GiftFriendFact,
  type GiftPlan,
} from "./gift-schedule";
import { randomUUID, createHash } from "node:crypto";
import type { Order, State, Staff } from "./types";
import {
  checkoutSchema,
  orderActionSchema,
  type CheckoutInput,
} from "./validation";
import { isPublicGame, isPublicShopItem } from "./business";
import { calculateFortniteEtbPrice, calculateGameEtbPrice } from "./pricing";
import { assertPermission } from "./permissions";
import { z } from "zod";
import { syncOrderConversation } from "./portal-workflow";
import { nextTelegramContact } from "./support-routing";
import type { ContactMethod } from "./types";
export const tokenHash = (token: string) =>
  createHash("sha256").update(token).digest("hex");
export function resolveProduct(state: State, type: string, id: string) {
  if (state.settings.maintenanceMode)
    throw new Error("The store is temporarily closed");
  if (type === "GAME") {
    const game = state.games.find((g) => g.id === id);
    if (
      !game ||
      !isPublicGame(game, state.settings) ||
      !state.platforms.some((p) => p.id === game.platformId && p.isEnabled)
    )
      throw new Error("This game is unavailable");
    const price = calculateGameEtbPrice(
      game,
      state.pricingRules,
      state.settings,
    );
    return {
      id: game.id,
      title: game.title,
      image: game.coverImage,
      externalId: game.externalId,
      platformId: game.platformId,
      total: price.final,
      sourceUsd: price.source,
      sourceVbucks: null,
      ruleId: price.ruleId,
      mode: game.fulfillmentMode ?? state.settings.defaultFulfillmentMode,
      instructions:
        game.fulfillmentInstructions || state.settings.manualInstructions,
    };
  }
  if (type === "FORTNITE_GIFT") {
    const item = state.shopItems.find((i) => i.id === id);
    if (!item || !isPublicShopItem(item, state.exclusions))
      throw new Error("This shop item is unavailable");
    return {
      id: item.id,
      title: item.name,
      image: item.image,
      externalId: item.externalId,
      platformId: "epic",
      total: calculateFortniteEtbPrice(item.vbucksAmount, state.settings),
      sourceUsd: null,
      sourceVbucks: item.vbucksAmount,
      ruleId: null,
      mode: "EPIC_GIFT" as const,
      instructions: state.settings.giftingPolicyText,
    };
  }
  if (type === "VBUCKS_SERVICE") {
    const item = state.packages.find((i) => i.id === id && i.isVisible);
    if (!item) throw new Error("This package is unavailable");
    return {
      id: item.id,
      title: item.name,
      image: item.image,
      externalId: item.id,
      platformId: "epic",
      total: item.etbPrice,
      sourceUsd: null,
      sourceVbucks: item.vbucksAmount,
      ruleId: null,
      mode: "ACCOUNT_SERVICE" as const,
      instructions: state.settings.vbucksInstructions,
    };
  }
  throw new Error("Unknown product type");
}
/**
 * What the server learned from Epic just before the order was saved: the
 * customer's friendship with each of our gifting accounts (`null` if Epic could
 * not be asked), plus gifts already planned for earlier lines of the same cart.
 */
export const AUTO_APPROVAL_NOTE =
  "Approved automatically when the order was placed: the item was available and could be delivered in time.";
export type GiftOrderContext = {
  facts: GiftFriendFact[] | null;
  planned?: Array<{ botId: string; atMs: number }>;
};
export function createOrder(
  state: State,
  raw: CheckoutInput,
  token: string,
  now = new Date(),
  assignedSupport?: ContactMethod | null,
  gift?: GiftOrderContext,
): Order {
  const input = checkoutSchema.parse(raw);
  const existing = state.orders.find(
    (o) => o.idempotencyKey === input.idempotencyKey,
  );
  if (existing) {
    if (existing.accessTokenHash !== tokenHash(token))
      throw new Error("Duplicate request");
    return existing;
  }
  const product = resolveProduct(state, input.orderType, input.productId),
    settings = state.settings;
  if (!input.acceptedPolicy)
    throw new Error("Please confirm the fulfillment policy");
  if (product.total <= 0) throw new Error("Product price is not configured");
  if (
    input.expectedTotal !== undefined &&
    Math.abs(product.total - input.expectedTotal) > 0.005
  )
    throw new Error(
      "The price changed. Refresh checkout and review the updated total.",
    );
  if (input.orderType !== "VBUCKS_SERVICE") {
    for (const [field, value] of [
      [settings.phoneField, input.phone],
      [settings.emailField, input.email],
    ] as const) {
      if (field === "REQUIRED" && !value?.trim())
        throw new Error("A required contact field is missing");
    }
  }
  const region = (input.customerRegion || "ET").toUpperCase();
  if (region !== "ET")
    throw new Error("This service is available to Ethiopian accounts only");
  const requirements = productRequirements(
    state,
    input.orderType,
    product.id,
    product.mode,
  );
  if (requirements.requireEpicUsername && !input.epicUsername)
    throw new Error("Epic Games display name is required");
  if (!input.identityConfirmed)
    throw new Error("Review and confirm your gaming usernames");
  if (
    (product.mode === "EPIC_GIFT" ||
      requirements.requireFriendRequest ||
      requirements.showGiftingWarning) &&
    !input.giftConfirmed
  )
    throw new Error("Confirm the gifting waiting requirement");
  if (input.sellerAccountId || input.friendRequestSentAt)
    throw new Error(
      "Seller assignment and friend requests happen after order creation",
    );
  const linked = input.linkedIdentities ?? [],
    seen = new Set<string>();
  for (const identity of linked) {
    const platform = state.identityPlatforms.find(
      (p) => p.id === identity.platformId,
    );
    if (
      !platform ||
      platform.code === "EPIC" ||
      !allowedIdentity(platform, requirements)
    )
      throw new Error("An identity platform is unavailable");
    if (seen.has(platform.id))
      throw new Error("Enter each linked platform once");
    if (platform.code === "OTHER" && !identity.customPlatformName?.trim())
      throw new Error("Enter the name of your other platform");
    seen.add(platform.id);
  }
  if (
    input.paymentMethodId &&
    !state.paymentMethods.some(
      (p) => p.id === input.paymentMethodId && p.isEnabled,
    )
  )
    throw new Error("Payment method is unavailable");
  // Will the gift actually reach this customer before the offer ends? Checked
  // here on the server, whatever the browser claimed.
  let plan: GiftPlan | null = null;
  if (requirements.requireFriendRequest || input.orderType === "FORTNITE_GIFT") {
    const waitHours = giftWaitHours(settings);
    if (input.orderType === "FORTNITE_GIFT")
      plan = planGiftDelivery({
        state,
        now,
        productId: product.id,
        facts: gift?.facts ?? null,
        region,
        waitHours,
        extraPlanned: gift?.planned,
      });
    else if (input.orderType === "GAME") {
      // A game is bought at the price in force on the day it is gifted, so a
      // sale that ends before delivery would change what we pay for it.
      const saleEnd = activeSaleEndsAtMs(
        state.games.find((g) => g.id === product.id),
        now,
      );
      if (saleEnd !== null)
        plan = planGiftDelivery({
          state,
          now,
          type: "GAME",
          leavesAtMs: saleEnd,
          facts: gift?.facts ?? null,
          region,
          waitHours,
        });
    }
    // With no gifting account online the order is still saved unassigned (the
    // team assigns one later); the checkout page itself tells shoppers when our
    // accounts are offline. Only a certain miss of the deadline stops the order.
    if (plan && plan.verdict === "TOO_LATE")
      throw new Error(
        input.orderType === "GAME"
          ? "This sale ends before we can deliver the game to you (Epic requires 48 hours of friendship before gifting), so we can't offer it at this price. Please check back after the sale or choose another game."
          : giftPlanMessage(plan, {
              timezone: settings.timezone,
              waitHours,
            }),
      );
    if (plan?.botId && plan.deliverableAtMs !== null)
      gift?.planned?.push({ botId: plan.botId, atMs: plan.deliverableAtMs });
  }
  const timestamp = now.toISOString(),
    support =
      assignedSupport === undefined
        ? nextTelegramContact(state)
        : assignedSupport,
    year = new Intl.DateTimeFormat("en", {
      timeZone: settings.timezone,
      year: "numeric",
    }).format(now);
  const sequence =
    state.orders.reduce(
      (max, o) => Math.max(max, Number(o.orderNumber.split("-").at(-1)) || 0),
      0,
    ) + 1;
  const order: Order = {
    id: randomUUID(),
    createdAt: timestamp,
    updatedAt: timestamp,
    orderNumber: `${settings.orderPrefix}-${year}-${String(sequence).padStart(6, "0")}`,
    orderType: input.orderType,
    status: requirements.requireFriendRequest
      ? "WAITING_FOR_CUSTOMER"
      : "PAYMENT_PENDING",
    platformId: product.platformId,
    productId: product.id,
    externalProductId: product.externalId,
    productTitleSnapshot: product.title,
    productImageSnapshot: product.image,
    sourceUsdSnapshot: product.sourceUsd,
    sourceVbucksSnapshot: product.sourceVbucks,
    ...(input.orderType === "FORTNITE_GIFT"
      ? {
          shopSnapshotId:
            state.shopHealth.snapshotId ?? state.shopHealth.lastUpdated,
        }
      : {}),
    ...(plan
      ? {
          itemLeavesAt:
            plan.leavesAtMs !== null
              ? new Date(plan.leavesAtMs).toISOString()
              : null,
          deliverableAt:
            plan.deliverableAtMs !== null
              ? new Date(plan.deliverableAtMs).toISOString()
              : null,
        }
      : {}),
    etbTotal: product.total,
    pricingRuleIdSnapshot: product.ruleId,
    exchangeRateSnapshot: settings.usdToEtbRate,
    sourceCostEtbSnapshot: null,
    epicUsername: input.epicUsername,
    telegramUsername: input.telegramUsername,
    supportContactId: support?.id ?? null,
    supportTelegramUsernameSnapshot: support?.value ?? null,
    supportContactLabelSnapshot: support?.label ?? null,
    phone: settings.phoneField === "DISABLED" ? null : input.phone || null,
    email: settings.emailField === "DISABLED" ? null : input.email || null,
    customerRegion: region,
    friendRequestSentAt: null,
    estimatedEligibilityAt: null,
    friendshipVerifiedAt: null,
    paymentMethodId: input.paymentMethodId || null,
    paymentStatus: "NOT_SUBMITTED",
    paymentReference: null,
    fulfillmentMode: product.mode,
    fulfillmentStatus: requirements.requireFriendRequest
      ? "WAITING"
      : "NOT_READY",
    sellerAccountId: null,
    customerNotes: input.customerNotes ?? "",
    adminNotes: "",
    refundStatus: "NONE",
    failureReason: "",
    completedAt: null,
    cancelledAt: null,
    idempotencyKey: input.idempotencyKey,
    accessTokenHash: tokenHash(token),
  };
  state.orders.push(order);
  // The item was checked above (it exists, is on sale, and a gift can still reach
  // the customer in time), so availability is approved right away. Only an Item
  // Shop gift with no gifting account online waits for a person to look at it.
  const autoApproved = !(
    input.orderType === "FORTNITE_GIFT" && plan?.verdict === "NO_BOT"
  );
  state.orderApprovals.push({
    id: randomUUID(),
    orderId: order.id,
    status: autoApproved ? "APPROVED" : "PENDING",
    approvedAt: autoApproved ? timestamp : null,
    // Same validity window as a manual approval; it is renewed automatically
    // when the customer starts paying (see beginPaymentSession).
    expiresAt: autoApproved
      ? new Date(
          now.getTime() + settings.approvalValidityHours * 3600000,
        ).toISOString()
      : null,
    adminId: null,
    note: autoApproved ? AUTO_APPROVAL_NOTE : "",
    createdAt: timestamp,
    updatedAt: timestamp,
  });
  // The account to add as a friend. If Epic told us which of our accounts this
  // customer is already friends with (or is closest to), that one wins, so an
  // existing friendship is never thrown away by assigning a different account.
  const byId = (id?: string | null) =>
    id ? state.sellerAccounts.find((a) => a.id === id) : undefined;
  const suggested = requirements.requireFriendRequest
    ? ((plan?.friendshipKnown ? byId(plan.botId) : undefined) ??
      byId(matchingRelationships(state, order)[0]?.sellerEpicAccountId) ??
      byId(plan?.botId) ??
      suggestSellerEpicAccount(state, order, now, input.orderType))
    : null;
  state.orderRequirements.push({
    ...requirements,
    id: randomUUID(),
    orderId: order.id,
    friendshipWaitHours: settings.friendshipWaitHours,
    suggestedSellerAccountId: suggested?.id ?? null,
    identityConfirmedAt: timestamp,
    createdAt: timestamp,
  });
  const epic = state.identityPlatforms.find((p) => p.code === "EPIC");
  if (input.epicUsername) {
    if (!epic) throw new Error("Epic identity platform is unavailable");
    state.gamingIdentities.push({
      id: randomUUID(),
      orderId: order.id,
      platformId: epic.id,
      platformNameSnapshot: epic.name,
      customPlatformName: null,
      username: input.epicUsername,
      isPrimary: true,
      createdAt: timestamp,
    });
  }
  for (const identity of linked) {
    const platform = state.identityPlatforms.find(
      (p) => p.id === identity.platformId,
    )!;
    state.gamingIdentities.push({
      id: randomUUID(),
      orderId: order.id,
      platformId: platform.id,
      platformNameSnapshot: platform.name,
      customPlatformName:
        platform.code === "OTHER" ? identity.customPlatformName! : null,
      username: identity.username,
      isPrimary: false,
      createdAt: timestamp,
    });
  }
  if (suggested && settings.sellerAssignmentMode === "AUTO_ASSIGN")
    assignSeller(
      state,
      order,
      suggested.id,
      null,
      "Automatic initial assignment",
      false,
      now,
    );

  const alreadyEligible =
    Boolean(
      plan?.friendshipKnown &&
        (plan.verdict === "IMMEDIATE" ||
          plan.deliverableAtMs === null ||
          plan.deliverableAtMs <= now.getTime() + 60000),
    ) ||
    Boolean(
      gift?.facts?.some(
        (f) =>
          f.botId === (order.sellerAccountId || suggested?.id) &&
          f.hoursUntilEligible === 0,
      ),
    );

  if (alreadyEligible) {
    if (!order.sellerAccountId && suggested) {
      assignSeller(
        state,
        order,
        suggested.id,
        null,
        "Automatic assignment for verified friend",
        false,
        now,
      );
    }
    order.friendshipVerifiedAt = timestamp;
    order.friendRequestSentAt = timestamp;
    order.fulfillmentStatus = "NOT_READY";
    order.status = "PAYMENT_PENDING";
    const req = state.friendshipRequests.find(
      (r) =>
        r.orderId === order.id &&
        r.sellerEpicAccountId === order.sellerAccountId &&
        r.status !== "REPLACED",
    );
    if (req) {
      req.status = "VERIFIED";
      req.sentAt = timestamp;
      req.verifiedAt = timestamp;
      req.estimatedEligibleAt = timestamp;
    }
    rememberFriendship(state, order, "system", now);
  }
  state.orderHistory.push({
    id: randomUUID(),
    orderId: order.id,
    previousStatus: "",
    newStatus: order.status,
    adminId: "guest",
    note: "Guest order created; price snapshot saved.",
    createdAt: timestamp,
  });
  return order;
}
/** Payment verified, friendship verified (when required unless manually overridden by admin) and no refund in the way. */
export function assertOrderReadyForFulfillment(
  state: State,
  order: Order,
  options?: { allowManualOverride?: boolean },
) {
  if (!options?.allowManualOverride && order.paymentStatus !== "VERIFIED")
    throw new Error("Verify payment before fulfillment");
  if (
    !options?.allowManualOverride &&
    orderRequirements(state, order).requireFriendRequest &&
    activeFriendship(state, order)?.status !== "VERIFIED"
  )
    throw new Error("Verify friendship and assign a seller first");
  if (
    order.refundStatus !== "NONE" &&
    order.refundStatus !== "REJECTED" &&
    order.refundStatus !== "PARTIAL"
  )
    throw new Error("Resolve the refund before fulfillment");
}

/**
 * Marks an order delivered. Gifts sent from one of our accounts are also
 * written to the fulfillment ledger, which is what counts a bot's daily gifts.
 */
export function completeOrderDelivery(
  state: State,
  order: Order,
  timestamp: string,
) {
  order.status = "COMPLETED";
  order.fulfillmentStatus = "DELIVERED";
  order.completedAt = timestamp;
  if (order.paymentStatus !== "VERIFIED") {
    order.paymentStatus = "VERIFIED";
  }
  for (const v of state.paymentVerifications.filter(
    (pv) => pv.orderId === order.id || pv.orderIds?.includes(order.id),
  )) {
    if (v.status !== "VERIFIED" && v.status !== "REJECTED") {
      v.status = "VERIFIED";
      v.verifiedAt = timestamp;
      v.reviewedBy = "manual-admin";
    }
  }
  if (order.fulfillmentMode === "EPIC_GIFT") {
    const sellerId =
      order.sellerAccountId ||
      state.sellerAccounts.find((a) => a.isPrimary && a.status === "ACTIVE")?.id ||
      state.sellerAccounts.find((a) => a.status === "ACTIVE")?.id ||
      state.sellerAccounts[0]?.id ||
      "manual-admin";
    if (!order.sellerAccountId) {
      order.sellerAccountId = sellerId;
    }
    state.giftFulfillments.push({
      id: randomUUID(),
      orderId: order.id,
      sellerAccountId: sellerId,
      giftedAt: timestamp,
      fulfillmentType: order.fulfillmentMode,
    });
    if (!order.friendshipVerifiedAt) {
      order.friendshipVerifiedAt = timestamp;
    }
    const existingReq = state.friendshipRequests.find(
      (r) => r.orderId === order.id && r.status !== "REPLACED",
    );
    if (existingReq) {
      existingReq.status = "VERIFIED";
      existingReq.verifiedAt = timestamp;
      if (!existingReq.sentAt) existingReq.sentAt = timestamp;
    }
  }
}
export function updateOrder(
  state: State,
  raw: z.infer<typeof orderActionSchema>,
  admin: Staff,
  now = new Date(),
) {
  assertPermission(admin.role, "orders");
  const input = orderActionSchema.parse(raw);
  const order = state.orders.find((o) => o.id === input.orderId);
  if (!order) throw new Error("Order not found");
  const before = structuredClone(order),
    timestamp = now.toISOString();
  if (
    order.customerId &&
    ["verify-payment", "reject-payment", "pending-payment"].includes(
      input.action,
    )
  )
    throw new Error(
      "Use the payment verification review panel for customer account orders",
    );
  if (
    order.customerId &&
    input.action === "complete" &&
    order.fulfillmentMode !== "EPIC_GIFT" &&
    (!input.confirmed || !state.deliveries.some((d) => d.orderId === order.id))
  )
    throw new Error("Send delivery information and confirm completion first");
  const terminal = ["CANCELLED", "REFUNDED", "COMPLETED"].includes(
    order.status,
  );
  if (
    terminal &&
    ![
      "note",
      "refund",
      "process-refund",
      "complete-refund",
      "reject-refund",
    ].includes(input.action)
  )
    throw new Error("This order is closed. Use notes or the refund flow.");
  const ready = (allowManualOverride = false) =>
    assertOrderReadyForFulfillment(state, order, { allowManualOverride });
  if (input.action === "approve-availability") {
    resolveProduct(state, order.orderType, order.productId);
    approveAvailability(state, order, admin, true, input.note ?? "", now);
  }
  if (input.action === "decline-availability")
    approveAvailability(state, order, admin, false, input.note ?? "", now);
  if (input.action === "reuse-friendship")
    reuseFriendship(
      state,
      order,
      input.relationshipId ?? "",
      admin,
      input.confirmed ?? false,
      now,
    );
  if (input.action === "verify-payment") {
    if (approvalFor(state, order)?.status !== "APPROVED")
      throw new Error("Approve availability before verifying payment");
    order.paymentStatus = "VERIFIED";
    order.paymentReference = input.reference || order.paymentReference;
    order.status = "PAID";
  }
  if (input.action === "reject-payment") {
    order.paymentStatus = "REJECTED";
    order.status = "PAYMENT_PENDING";
    order.fulfillmentStatus = "NOT_READY";
  }
  if (input.action === "pending-payment") {
    order.paymentStatus = "PENDING";
    order.status = "PAYMENT_REVIEW";
  }
  if (input.action === "verify-friendship") {
    verifyFriendship(state, order, now, { note: input.note });
    rememberFriendship(state, order, admin.id, now);
  }
  if (input.action === "record-friendship") {
    let r = activeFriendship(state, order);
    if (!r) throw new Error("Assign a seller first");
    if (r.sentAt) {
      if (!input.note?.trim())
        throw new Error(
          "Enter an admin note explaining the friendship time correction",
        );
      r.status = "REPLACED";
      r.updatedAt = timestamp;
      r = {
        ...r,
        id: randomUUID(),
        status: "NOT_SENT",
        sentAt: null,
        estimatedEligibleAt: null,
        verifiedAt: null,
        createdAt: timestamp,
        updatedAt: timestamp,
      };
      state.friendshipRequests.push(r);
    }
    recordFriendship(
      state,
      order,
      {
        sellerAccountId: r.sellerEpicAccountId,
        friendshipId: r.id,
        sentAt: input.friendRequestSentAt ?? "",
        confirmed: true,
      },
      now,
    );
  }
  if (input.action === "assign-seller")
    assignSeller(
      state,
      order,
      input.sellerAccountId ?? "",
      admin.id,
      input.note ?? "",
      input.confirmReassignment ?? false,
      now,
    );
  if (input.action === "processing") {
    ready(input.confirmed ?? false);
    order.status = "PROCESSING";
    order.fulfillmentStatus = "PROCESSING";
  }
  if (input.action === "complete") {
    ready(input.confirmed ?? false);
    completeOrderDelivery(state, order, timestamp);
  }
  if (input.action === "cancel") {
    if (order.paymentStatus === "PENDING")
      throw new Error(
        "Review the submitted payment before cancelling this order",
      );
    order.status =
      order.paymentStatus === "VERIFIED" ? "REFUND_REQUIRED" : "CANCELLED";
    order.cancelledAt = timestamp;
  }
  if (input.action === "fail") {
    if (
      ![
        "REGIONAL_RESTRICTION",
        "RECIPIENT_OWNS_ITEM",
        "PRODUCT_UNAVAILABLE",
        "FRIENDSHIP_NOT_ELIGIBLE",
        "SELLER_LIMIT",
        "PAYMENT_PROBLEM",
        "OTHER",
      ].includes(input.reason ?? "")
    )
      throw new Error("Select a valid failure reason");
    order.failureReason = input.reason!;
    order.fulfillmentStatus = "FAILED";
    order.status =
      order.paymentStatus === "VERIFIED" ? "REFUND_REQUIRED" : "FAILED";
  }
  if (input.action === "status") {
    if (
      ![
        "NEW",
        "WAITING_FOR_CUSTOMER",
        "WAITING_FOR_FRIENDSHIP",
        "READY_FOR_VERIFICATION",
        "PAYMENT_PENDING",
        "PAYMENT_REVIEW",
        "QUEUED",
      ].includes(input.status ?? "")
    )
      throw new Error(
        "Use the dedicated payment, fulfillment, or refund action",
      );
    if (input.status === "QUEUED") ready();
    order.status = input.status as Order["status"];
  }
  if (input.action === "note") order.adminNotes = input.note ?? "";
  if (input.action === "refund") {
    if (!["VERIFIED", "REFUNDED"].includes(order.paymentStatus))
      throw new Error("Only verified payments can be refunded");
    const used = state.refunds
      .filter((r) => r.orderId === order.id && r.status !== "REJECTED")
      .reduce((s, r) => s + r.amountEtb, 0);
    if (!input.amount || input.amount + used > order.etbTotal)
      throw new Error("Refund exceeds the remaining paid amount");
    if (
      ![
        "REGION_RESTRICTION",
        "PRODUCT_UNAVAILABLE",
        "FULFILLMENT_FAILED",
        "DUPLICATE_PAYMENT",
        "CUSTOMER_REQUEST",
        "OTHER",
      ].includes(input.reason ?? "")
    )
      throw new Error("Choose a refund reason");
    state.refunds.push({
      id: randomUUID(),
      createdAt: timestamp,
      updatedAt: timestamp,
      orderId: order.id,
      amountEtb: input.amount,
      reason: input.reason!,
      paymentMethodId: order.paymentMethodId,
      reference: input.reference ?? "",
      status: "PENDING",
      createdBy: admin.id,
      completedAt: null,
    });
    order.refundStatus = "PENDING";
    order.status = "REFUND_REQUIRED";
  }
  if (
    ["process-refund", "complete-refund", "reject-refund"].includes(
      input.action,
    )
  ) {
    const refund = state.refunds.find(
      (r) => r.id === input.refundId && r.orderId === order.id,
    );
    if (!refund || ["COMPLETED", "REJECTED"].includes(refund.status))
      throw new Error("Refund is not actionable");
    if (input.action === "complete-refund" && !input.reference?.trim())
      throw new Error("Record the manual refund transfer reference");
    refund.status =
      input.action === "process-refund"
        ? "PROCESSING"
        : input.action === "complete-refund"
          ? "COMPLETED"
          : "REJECTED";
    refund.updatedAt = timestamp;
    refund.reference = input.reference ?? refund.reference;
    refund.completedAt = refund.status === "COMPLETED" ? timestamp : null;
    order.refundStatus = refund.status;
    const refunded = state.refunds
      .filter((r) => r.orderId === order.id && r.status === "COMPLETED")
      .reduce((s, r) => s + r.amountEtb, 0);
    const outstanding = state.refunds.filter(
      (r) =>
        r.orderId === order.id && ["PENDING", "PROCESSING"].includes(r.status),
    );
    order.refundStatus = outstanding.some((r) => r.status === "PROCESSING")
      ? "PROCESSING"
      : outstanding.length
        ? "PENDING"
        : refunded >= order.etbTotal
          ? "COMPLETED"
          : refunded > 0
            ? "PARTIAL"
            : "REJECTED";
    order.status =
      refunded >= order.etbTotal
        ? "REFUNDED"
        : order.refundStatus === "PROCESSING"
          ? "REFUND_PROCESSING"
          : outstanding.length || order.cancelledAt || order.failureReason
            ? "REFUND_REQUIRED"
            : order.completedAt
              ? "COMPLETED"
              : "PAID";
    if (refunded >= order.etbTotal) order.paymentStatus = "REFUNDED";
  }
  // An admin acting on a paid-or-queued Item Shop order whose item has left the
  // shop gets an explicit note on the order, so nobody fulfils it blindly.
  if (
    order.orderType === "FORTNITE_GIFT" &&
    !["COMPLETED", "CANCELLED", "REFUNDED", "FAILED"].includes(order.status) &&
    [
      "verify-payment",
      "verify-friendship",
      "reuse-friendship",
      "processing",
    ].includes(input.action) &&
    itemAvailability(state, order.productId, now).gone
  )
    addAdminNote(order, ITEM_LEFT_NOTE);
  order.updatedAt = timestamp;
  state.orderHistory.push({
    id: randomUUID(),
    orderId: order.id,
    previousStatus: before.status,
    newStatus: order.status,
    adminId: admin.id,
    note: input.note || input.action,
    createdAt: timestamp,
  });
  state.auditLogs.push({
    id: randomUUID(),
    adminId: admin.id,
    action: input.action,
    entityType: "orders",
    entityId: order.id,
    beforeJson: {
      status: before.status,
      paymentStatus: before.paymentStatus,
      fulfillmentStatus: before.fulfillmentStatus,
    },
    afterJson: {
      status: order.status,
      paymentStatus: order.paymentStatus,
      fulfillmentStatus: order.fulfillmentStatus,
    },
    createdAt: timestamp,
  });
  syncOrderConversation(state, order, before);
  return order;
}
