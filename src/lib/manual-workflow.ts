import type { State, Order, Staff } from "./types";
import {
  activeFriendship,
  assignSeller,
  orderRequirements,
  recordFriendship,
  verifyFriendship,
  sellerAvailable,
  suggestSellerEpicAccount,
} from "./epic-workflow";
import { assertPermission } from "./permissions";
import { giftOrderHealth } from "./gift-schedule";
const uid = () => crypto.randomUUID();
export const approvalFor = (s: State, o: Order) =>
  s.orderApprovals.find((a) => a.orderId === o.id);
export function availabilityApproved(s: State, o: Order, now = new Date()) {
  const a = approvalFor(s, o);
  return (
    a?.status === "APPROVED" &&
    (!a.expiresAt ||
      Date.parse(a.expiresAt) > now.getTime() ||
      ["VERIFIED", "REFUNDED"].includes(o.paymentStatus))
  );
}
/**
 * An automatic approval that went stale while the order was unpaid is renewed
 * when the customer starts paying (the delivery check just before it has
 * confirmed the item can still reach them). Approvals a person gave or pulled
 * back are never touched.
 */
export function renewExpiredApproval(s: State, o: Order, now = new Date()) {
  const a = approvalFor(s, o);
  if (
    !a ||
    a.status !== "APPROVED" ||
    a.adminId !== null ||
    !a.expiresAt ||
    Date.parse(a.expiresAt) > now.getTime() ||
    ["VERIFIED", "REFUNDED"].includes(o.paymentStatus)
  )
    return;
  a.expiresAt = new Date(
    now.getTime() + s.settings.approvalValidityHours * 3600000,
  ).toISOString();
  a.updatedAt = now.toISOString();
}
export function approveAvailability(
  s: State,
  o: Order,
  admin: Staff,
  approved: boolean,
  note: string,
  now = new Date(),
) {
  assertPermission(admin.role, "orders");
  if (["CANCELLED", "COMPLETED", "REFUNDED"].includes(o.status))
    throw new Error("This order is closed");
  if (!approved && o.paymentStatus === "VERIFIED")
    throw new Error("Use the refund flow for a paid order");
  if (!approved && o.paymentStatus === "PENDING")
    throw new Error("Review the submitted payment before declining this item");
  if (!approved && !note.trim())
    throw new Error("Explain why this item cannot be supplied");
  const a = approvalFor(s, o);
  if (!a) throw new Error("Order approval is missing");
  a.status = approved ? "APPROVED" : "DECLINED";
  a.approvedAt = approved ? now.toISOString() : null;
  a.expiresAt = approved
    ? new Date(
        now.getTime() + s.settings.approvalValidityHours * 3600000,
      ).toISOString()
    : null;
  a.adminId = admin.id;
  a.note = note.trim();
  a.updatedAt = now.toISOString();
  if (!approved) {
    o.status = "CANCELLED";
    o.cancelledAt = now.toISOString();
    o.failureReason = note.trim();
  } else if (o.status === "NEW") o.status = "WAITING_FOR_CUSTOMER";
}
export const identityKey = (username: string, region: string | null) =>
  username.trim().normalize("NFKC").toLowerCase() +
  "|" +
  (region?.toUpperCase() || "UNSPECIFIED");
export function matchingRelationships(s: State, o: Order) {
  const customer = s.customerAccounts.find(
    (c) => c.identityKey === identityKey(o.epicUsername, o.customerRegion),
  );
  if (!customer) return [];
  return s.verifiedFriendships.filter(
    (r) =>
      r.customerAccountId === customer.id &&
      r.status === "ACTIVE" &&
      s.sellerAccounts.some(
        (a) =>
          a.id === r.sellerEpicAccountId &&
          sellerAvailable(a, o.customerRegion),
      ),
  );
}
export function rememberFriendship(
  s: State,
  o: Order,
  adminId: string,
  now = new Date(),
) {
  const f = activeFriendship(s, o);
  if (!f?.verifiedAt || !f.sentAt) return;
  const key = identityKey(o.epicUsername, o.customerRegion),
    stamp = now.toISOString();
  let customer = s.customerAccounts.find((c) => c.identityKey === key);
  if (!customer) {
    customer = {
      id: uid(),
      identityKey: key,
      epicDisplayName: o.epicUsername,
      region: o.customerRegion,
      createdAt: stamp,
      updatedAt: stamp,
    };
    s.customerAccounts.push(customer);
  } else customer.updatedAt = stamp;
  let relation = s.verifiedFriendships.find(
    (r) =>
      r.customerAccountId === customer.id &&
      r.sellerEpicAccountId === f.sellerEpicAccountId,
  );
  if (!relation) {
    relation = {
      id: uid(),
      customerAccountId: customer.id,
      sellerEpicAccountId: f.sellerEpicAccountId,
      customerEpicUsernameSnapshot: o.epicUsername,
      sellerDisplayNameSnapshot: f.sellerDisplayNameSnapshot,
      friendshipSince: f.sentAt,
      verifiedAt: stamp,
      verifiedByAdminId: adminId,
      sourceOrderId: o.id,
      status: "ACTIVE",
      note: "Manually verified in Epic",
      createdAt: stamp,
      updatedAt: stamp,
    };
    s.verifiedFriendships.push(relation);
  } else
    Object.assign(relation, {
      friendshipSince: f.sentAt,
      verifiedAt: stamp,
      verifiedByAdminId: adminId,
      sourceOrderId: o.id,
      status: "ACTIVE",
      updatedAt: stamp,
      customerEpicUsernameSnapshot: o.epicUsername,
      sellerDisplayNameSnapshot: f.sellerDisplayNameSnapshot,
    });
}
export function reuseFriendship(
  s: State,
  o: Order,
  id: string,
  admin: Staff,
  confirmed: boolean,
  now = new Date(),
) {
  assertPermission(admin.role, "orders");
  if (!confirmed)
    throw new Error(
      "Confirm the same recipient and seller are still friends in Epic",
    );
  const relationship = matchingRelationships(s, o).find((r) => r.id === id);
  if (!relationship)
    throw new Error(
      "This saved friendship is unavailable for this account and region",
    );
  if (
    o.sellerAccountId &&
    o.sellerAccountId !== relationship.sellerEpicAccountId
  )
    throw new Error(
      "Change the assigned seller explicitly before reusing this friendship",
    );
  if (!o.sellerAccountId)
    assignSeller(
      s,
      o,
      relationship.sellerEpicAccountId,
      admin.id,
      "Returning customer: seller confirmed manually",
      false,
      now,
    );
  let r = activeFriendship(s, o)!;
  if (r.sentAt) {
    r.status = "REPLACED";
    r.updatedAt = now.toISOString();
    r = {
      ...r,
      id: uid(),
      status: "NOT_SENT",
      sentAt: null,
      estimatedEligibleAt: null,
      verifiedAt: null,
      createdAt: now.toISOString(),
    };
    s.friendshipRequests.push(r);
  }
  recordFriendship(
    s,
    o,
    {
      sellerAccountId: r.sellerEpicAccountId,
      friendshipId: r.id,
      sentAt: relationship.friendshipSince,
      confirmed: true,
    },
    now,
    true,
  );
  verifyFriendship(s, o, now);
  rememberFriendship(s, o, admin.id, now);
  s.friendshipReuses.push({
    id: uid(),
    orderId: o.id,
    relationshipId: id,
    adminId: admin.id,
    createdAt: now.toISOString(),
  });
}
export const queueCategories = [
  {
    id: "reply",
    title: "Review requests",
    hint: "Confirm availability before payment",
  },
  {
    id: "assignment",
    title: "Assign a seller",
    hint: "Choose the exact Epic account",
  },
  {
    id: "customer",
    title: "Waiting for customer",
    hint: "Friend request still needed",
  },
  {
    id: "friendship",
    title: "Friendship checks",
    hint: "Watch the wait or verify eligibility",
  },
  {
    id: "payment",
    title: "Check payment",
    hint: "Review submitted transaction references",
  },
  {
    id: "ready",
    title: "Ready to deliver",
    hint: "Fulfill and mark completed",
  },
  {
    id: "problem",
    title: "Problems & refunds",
    hint: "Resolve failed delivery and refunds",
  },
] as const;
export type QueueCategory = (typeof queueCategories)[number]["id"];
export function orderQueue(
  s: State,
  o: Order,
  now = new Date(),
): QueueCategory | null {
  if (["COMPLETED", "CANCELLED", "REFUNDED"].includes(o.status)) return null;
  if (
    ["FAILED", "REFUND_REQUIRED", "REFUND_PROCESSING"].includes(o.status) ||
    ["PENDING", "PROCESSING"].includes(o.refundStatus)
  )
    return "problem";
  // A payment someone has to look at: a submitted reference, a payment the
  // bank check passed but a person has not approved, or one flagged for review.
  // This comes before the Item Shop check so the Payments count and the
  // "Check payment" stage always agree: money is decided first, then (if the
  // item left the shop) deliver-or-refund.
  if (
    ["PENDING", "MANUAL_REVIEW", "AUTO_VERIFIED_AWAITING_ADMIN"].includes(
      o.paymentStatus,
    )
  )
    return "payment";
  // An Item Shop item that has left the shop (or can no longer be delivered in
  // time) needs a person to decide: deliver anyway, or refund.
  const delivery = giftOrderHealth(s, o, now).state;
  if (delivery === "ITEM_LEFT" || delivery === "TOO_LATE") return "problem";
  if (!availabilityApproved(s, o, now)) return "reply";
  const requirements = orderRequirements(s, o),
    friend = activeFriendship(s, o);
  if (requirements.requireFriendRequest && !o.sellerAccountId)
    return "assignment";
  if (requirements.requireFriendRequest && !friend?.sentAt) return "customer";
  if (requirements.requireFriendRequest && !friend?.verifiedAt)
    return "friendship";
  if (o.paymentStatus !== "VERIFIED") return "customer";
  return "ready";
}

/**
 * With seller assignment set to AUTO_ASSIGN, an order that reached the
 * "assign a seller" step (approved, no Epic account yet; the same orders checkout assigns in this mode) gets one without
 * a person: the account chosen when the order was placed (it already weighed
 * free gifting slots), or the best available one. Orders that already have an
 * Epic account are never changed. Returns how many orders were assigned.
 */
export function autoAssignWaitingSellers(s: State, now = new Date()): number {
  if (s.settings.sellerAssignmentMode !== "AUTO_ASSIGN") return 0;
  let assigned = 0;
  for (const o of s.orders) {
    if (o.sellerAccountId || orderQueue(s, o, now) !== "assignment") continue;
    const planned = s.sellerAccounts.find(
        (a) =>
          a.id ===
          s.orderRequirements.find((r) => r.orderId === o.id)
            ?.suggestedSellerAccountId,
      ),
      pick =
        planned && sellerAvailable(planned, o.customerRegion)
          ? planned
          : suggestSellerEpicAccount(s, o, now, o.orderType);
    if (!pick) continue;
    try {
      assignSeller(s, o, pick.id, null, "Automatic assignment", false, now);
      assigned++;
    } catch {
      // Left for a person; the Assign button stays available.
    }
  }
  return assigned;
}
