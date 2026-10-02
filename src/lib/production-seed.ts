import { createSeed } from "./seed";
const catalogTemplates = [
  ["provider-steam", "STEAM", "Steam", "PC"],
  ["provider-playstation", "PLAYSTATION", "PlayStation", "PlayStation"],
  ["provider-xbox", "XBOX", "Xbox", "Xbox"],
  ["provider-gift-cards", "GIFT_CARDS", "Gift Cards", "Gift Cards"],
];
export function assertUninitialized(state: Record<string, unknown>) {
  const settings = state.settings as Record<string, unknown> | undefined;
  if (
    settings?.storeName ||
    Object.entries(state).some(
      ([key, value]) =>
        !["identityPlatforms", "requirementConfigs"].includes(key) &&
        Array.isArray(value) &&
        value.some(
          (row) =>
            key !== "platforms" ||
            !catalogTemplates.some(
              ([id, code]) =>
                row.id === id &&
                row.code === code &&
                row.adapter === "manual" &&
                row.isEnabled === false,
            ),
        ),
    )
  )
    throw new Error(
      "Database is already initialized. Seed never overwrites an existing store.",
    );
}
export function createProductionSeed() {
  const seed = createSeed();
  seed.platforms[0] = {
    ...seed.platforms[0],
    groupName: "PC",
    adapter: "epic",
    priceTtlSeconds: 900,
    detailTtlSeconds: 86400,
    sortOrder: 0,
  };
  seed.platforms.push(
    ...catalogTemplates.map(([id, code, name, groupName], index) => ({
      id,
      code,
      name,
      groupName,
      adapter: "manual" as const,
      isEnabled: false,
      priceTtlSeconds: 900,
      detailTtlSeconds: 86400,
      sortOrder: (index + 1) * 10,
      createdAt: new Date().toISOString(),
      updatedAt: new Date().toISOString(),
    })),
  );
  // Keep merchant configuration templates; never publish sample inventory or transactions.
  for (const key of [
    "staff",
    "orders",
    "refunds",
    "sellerAccounts",
    "gamingIdentities",
    "sellerAssignments",
    "friendshipRequests",
    "orderRequirements",
    "orderApprovals",
    "purchaseRequests",
    "requestItems",
    "customerAccounts",
    "verifiedFriendships",
    "friendshipReuses",
    "orderHistory",
    "giftFulfillments",
    "proofs",
    "priceChanges",
    "syncJobs",
    "auditLogs",
    "games",
    "shopItems",
    "packages",
    "contactMethods",
  ] as const)
    seed[key] = [];
  seed.settings.maintenanceMode = true;
  seed.paymentMethods.forEach((p) => (p.isEnabled = false));
  seed.shopHealth = {
    status: "EMPTY",
    lastUpdated: "",
    error: "Synchronize the live shop before enabling sales",
  };
  return seed;
}
