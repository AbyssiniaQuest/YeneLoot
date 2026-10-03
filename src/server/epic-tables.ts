import { workflowTables } from "./workflow-tables";
// Explicit relational columns shared by the SQLite adapter and PostgreSQL migration.
export type EpicColumn = {
  type: "text" | "boolean" | "integer" | "real";
  nullable?: boolean;
  ref?: string;
};
export type EpicTable = {
  key: string;
  name: string;
  columns: Record<string, EpicColumn>;
  immutable?: boolean;
};
const fields = (
  names: string,
  type: EpicColumn["type"] = "text",
  nullable = false,
) =>
  Object.fromEntries(
    names
      .split(" ")
      .filter(Boolean)
      .map((n) => [n, { type, nullable }]),
  ) as Record<string, EpicColumn>;
const base = fields("id createdAt updatedAt");
const flags = fields(
  "requireEpicUsername allowPlayStationUsername allowXboxUsername allowNintendoUsername allowAdditionalPlatformIdentities requireFriendRequest requireFriendshipWait requireTelegramUsername showGiftingWarning",
  "boolean",
);
const order = { type: "text", ref: "orders" } as const;
const seller = { type: "text", ref: "seller_epic_accounts" } as const;
export const epicTables: EpicTable[] = [
  {
    key: "identityPlatforms",
    name: "gaming_identity_platforms",
    columns: {
      ...base,
      ...fields("code name icon placeholder"),
      ...fields("isEnabled", "boolean"),
      ...fields("sortOrder", "integer"),
    },
  },
  {
    key: "sellerAccounts",
    name: "seller_epic_accounts",
    columns: {
      ...base,
      ...fields("label displayName status"),
      ...fields(
        "accountReference lastCheckedAt region notes epicAccountId deviceId secret launcherAuth vbucksSyncedAt giftingSyncedAt nextRecoveryText",
        "text",
        true,
      ),
      ...fields(
        "isEnabled isActive isPrimary acceptNewOrders",
        "boolean",
      ),
      ...fields("isHidden isDeleted", "boolean", true),
      ...fields("priority", "integer"),
      ...fields(
        "vbucksBalance availableSlots usedSlots friendsCount",
        "integer",
        true,
      ),
    },
  },
  {
    key: "requirementConfigs",
    name: "product_requirement_configs",
    columns: {
      ...base,
      ...flags,
      ...fields("name productType"),
      ...fields("fulfillmentMode productId", "text", true),
      ...fields("isEnabled", "boolean"),
    },
  },
  {
    key: "gamingIdentities",
    name: "order_gaming_identities",
    immutable: true,
    columns: {
      ...fields("id username platformNameSnapshot createdAt"),
      ...fields("customPlatformName", "text", true),
      ...fields("isPrimary", "boolean"),
      orderId: order,
      platformId: { type: "text", ref: "gaming_identity_platforms" },
    },
  },
  {
    key: "orderRequirements",
    name: "order_requirement_snapshots",
    immutable: true,
    columns: {
      ...fields("id identityConfirmedAt createdAt"),
      ...flags,
      ...fields("friendshipWaitHours", "real"),
      orderId: order,
      configId: {
        type: "text",
        nullable: true,
        ref: "product_requirement_configs",
      },
      suggestedSellerAccountId: { ...seller, nullable: true },
    },
  },
  {
    key: "sellerAssignments",
    name: "seller_account_assignment_history",
    immutable: true,
    columns: {
      ...fields("id reason createdAt"),
      ...fields("changedByAdminId", "text", true),
      orderId: order,
      previousSellerAccountId: { ...seller, nullable: true },
      newSellerAccountId: seller,
    },
  },
  {
    key: "friendshipRequests",
    name: "epic_friendship_requests",
    columns: {
      ...base,
      ...fields(
        "customerEpicUsernameSnapshot sellerDisplayNameSnapshot status",
      ),
      ...fields("sentAt estimatedEligibleAt verifiedAt", "text", true),
      orderId: order,
      sellerEpicAccountId: seller,
    },
  },
  ...workflowTables,
];
