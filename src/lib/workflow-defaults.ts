import type { State } from "./types";
import { upgradePortalState } from "./portal-defaults";
import type { WorkflowSettings } from "./workflow-types";
export const workflowSettings: WorkflowSettings = {
  approvalValidityHours: 24,
  approvalPendingText:
    "Your request is saved. Contact us to confirm availability and delivery. Please wait for approval before paying.",
  approvalApprovedText:
    "Availability has been checked. Complete any account requirements below, then follow the payment instructions. Our team checks each payment before delivery.",
  cartIntroText:
    "One request, one conversation. Add the products you want, enter your gaming details once, and we will confirm availability before you pay.",
};
export function upgradeWorkflowState(s: State) {
  s.settings = { ...workflowSettings, ...s.settings };
  s.orderApprovals ??= [];
  s.purchaseRequests ??= [];
  s.requestItems ??= [];
  s.customerAccounts ??= [];
  s.verifiedFriendships ??= [];
  s.friendshipReuses ??= [];
  for (const o of s.orders)
    if (!s.orderApprovals.some((a) => a.orderId === o.id)) {
      const paid =
        ["VERIFIED", "REFUNDED"].includes(o.paymentStatus) ||
        Boolean(o.completedAt);
      s.orderApprovals.push({
        id: `approval-${o.id}`,
        orderId: o.id,
        status: paid ? "APPROVED" : "PENDING",
        approvedAt: paid ? o.updatedAt : null,
        expiresAt: null,
        adminId: null,
        note: paid
          ? "Preserved existing verified payment"
          : "Awaiting availability review",
        createdAt: o.createdAt,
        updatedAt: o.updatedAt,
      });
    }
  // Preserve previous manual checks as suggestions; every new order still needs reconfirmation.
  for (const f of [...s.friendshipRequests].sort((a, b) =>
    (b.verifiedAt ?? "").localeCompare(a.verifiedAt ?? ""),
  )) {
    if (f.status !== "VERIFIED" || !f.sentAt || !f.verifiedAt) continue;
    const order = s.orders.find((o) => o.id === f.orderId);
    if (!order) continue;
    const key =
      f.customerEpicUsernameSnapshot.trim().normalize("NFKC").toLowerCase() +
      "|" +
      (order.customerRegion?.toUpperCase() || "UNSPECIFIED");
    let customer = s.customerAccounts.find((c) => c.identityKey === key);
    if (!customer) {
      customer = {
        id: `customer-${f.id}`,
        identityKey: key,
        epicDisplayName: f.customerEpicUsernameSnapshot,
        region: order.customerRegion,
        createdAt: f.createdAt,
        updatedAt: f.updatedAt,
      };
      s.customerAccounts.push(customer);
    }
    if (
      s.verifiedFriendships.some(
        (r) =>
          r.customerAccountId === customer.id &&
          r.sellerEpicAccountId === f.sellerEpicAccountId,
      )
    )
      continue;
    s.verifiedFriendships.push({
      id: `relationship-${f.id}`,
      customerAccountId: customer.id,
      sellerEpicAccountId: f.sellerEpicAccountId,
      customerEpicUsernameSnapshot: f.customerEpicUsernameSnapshot,
      sellerDisplayNameSnapshot: f.sellerDisplayNameSnapshot,
      friendshipSince: f.sentAt,
      verifiedAt: f.verifiedAt,
      verifiedByAdminId: "migration",
      sourceOrderId: order.id,
      status: "ACTIVE",
      note: "Imported existing manual verification; reconfirm before reuse",
      createdAt: f.createdAt,
      updatedAt: f.updatedAt,
    });
  }
  return upgradePortalState(s);
}
