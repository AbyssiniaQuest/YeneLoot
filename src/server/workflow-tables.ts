import type { EpicTable, EpicColumn } from "./epic-tables";
const f = (
  names: string,
  type: EpicColumn["type"] = "text",
  nullable = false,
) =>
  Object.fromEntries(
    names.split(" ").map((n) => [n, { type, nullable }]),
  ) as Record<string, EpicColumn>;
const base = f("id createdAt updatedAt"),
  order = { type: "text", ref: "orders" } as const;
export const workflowTables: EpicTable[] = [
  {
    key: "orderApprovals",
    name: "order_availability_approvals",
    columns: {
      ...base,
      orderId: order,
      ...f("status note"),
      ...f("approvedAt expiresAt adminId", "text", true),
    },
  },
  {
    key: "purchaseRequests",
    name: "purchase_requests",
    immutable: true,
    columns: {
      ...base,
      ...f("requestNumber idempotencyKey accessTokenHash"),
      ...f("totalEtbSnapshot", "real"),
    },
  },
  {
    key: "requestItems",
    name: "purchase_request_items",
    immutable: true,
    columns: {
      ...f("id createdAt"),
      orderId: order,
      requestId: { type: "text", ref: "purchase_requests" },
      ...f("position", "integer"),
    },
  },
  {
    key: "customerAccounts",
    name: "customer_gaming_accounts",
    columns: {
      ...base,
      ...f("identityKey epicDisplayName"),
      ...f("region", "text", true),
    },
  },
  {
    key: "verifiedFriendships",
    name: "verified_epic_friendships",
    columns: {
      ...base,
      customerAccountId: { type: "text", ref: "customer_gaming_accounts" },
      sellerEpicAccountId: { type: "text", ref: "seller_epic_accounts" },
      sourceOrderId: order,
      ...f(
        "customerEpicUsernameSnapshot sellerDisplayNameSnapshot friendshipSince verifiedAt verifiedByAdminId status note",
      ),
    },
  },
  {
    key: "friendshipReuses",
    name: "order_friendship_reuses",
    immutable: true,
    columns: {
      ...f("id createdAt adminId"),
      orderId: order,
      relationshipId: { type: "text", ref: "verified_epic_friendships" },
    },
  },
];
