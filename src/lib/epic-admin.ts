import type { State } from "./types";
import type {
  SellerEpicAccount,
  GamingIdentityPlatform,
  ProductRequirementConfig,
} from "./epic-types";
export function validateEpicSave(
  s: State,
  collection: string,
  value: unknown,
  previous: unknown,
) {
  if (collection === "sellerAccounts") {
    const a = value as SellerEpicAccount;
    a.isActive = a.isEnabled;
    if (a.isPrimary && (!a.isEnabled || a.status !== "ACTIVE"))
      throw new Error("A primary account must be enabled and active");
    if (a.isPrimary)
      s.sellerAccounts.forEach((other) => {
        if (other.id !== a.id) other.isPrimary = false;
      });
  }
  if (collection === "identityPlatforms") {
    const p = value as GamingIdentityPlatform,
      old = previous as GamingIdentityPlatform | null;
    if (old && old.code !== p.code)
      throw new Error(
        "Platform codes are permanent. Change the display label instead.",
      );
    if (p.code === "EPIC" && !p.isEnabled)
      throw new Error("Epic must stay enabled for Epic orders");
    if (s.identityPlatforms.some((a) => a.code === p.code && a.id !== p.id))
      throw new Error("Platform code already exists");
  }
  if (collection === "requirementConfigs") {
    const c = value as ProductRequirementConfig;
    if (
      c.productId &&
      !s.games.some((p) => p.id === c.productId) &&
      !s.shopItems.some((p) => p.id === c.productId) &&
      !s.packages.some((p) => p.id === c.productId)
    )
      throw new Error("Product ID does not exist");
    if (c.requireFriendshipWait && !c.requireFriendRequest)
      throw new Error("A friendship wait requires a friend request");
    if (
      s.requirementConfigs.some(
        (r) =>
          r.id !== c.id &&
          r.isEnabled &&
          c.isEnabled &&
          r.productType === c.productType &&
          r.fulfillmentMode === c.fulfillmentMode &&
          r.productId === c.productId,
      )
    )
      throw new Error(
        "An enabled configuration already exists for this scope. Edit it or disable it first.",
      );
  }
}
export function validateEpicDelete(
  s: State,
  collection: string,
  id: string,
  confirmed: boolean,
) {
  if (collection === "sellerAccounts") {
    if (!confirmed) throw new Error("Confirm account deletion");
    if (
      s.orders.some((o) => o.sellerAccountId === id) ||
      s.sellerAssignments.some(
        (a) => a.newSellerAccountId === id || a.previousSellerAccountId === id,
      ) ||
      s.friendshipRequests.some((r) => r.sellerEpicAccountId === id) ||
      s.orderRequirements.some((r) => r.suggestedSellerAccountId === id)
    )
      throw new Error("This account has order history. Archive it instead.");
  }
  if (collection === "identityPlatforms") {
    if (s.identityPlatforms.find((p) => p.id === id)?.code === "EPIC")
      throw new Error("The Epic identity platform is required");
    if (s.gamingIdentities.some((i) => i.platformId === id))
      throw new Error("This platform has order history. Disable it instead.");
  }
  if (
    collection === "requirementConfigs" &&
    s.orderRequirements.some((r) => r.configId === id)
  )
    throw new Error(
      "This configuration has order history. Disable it instead.",
    );
}
