import { upgradeWorkflowState } from "./workflow-defaults";
import type { State } from "./types";
import type {
  EpicSettings,
  GamingIdentityPlatform,
  ProductRequirementConfig,
  RequirementFlags,
} from "./epic-types";
export const epicSettings: EpicSettings = {
  sellerAssignmentMode: "MANUAL",
  purchaseNoticeTitle: "Before You Order",
  purchaseNoticeBody:
    "Enter your Epic Games display name exactly as it appears on your account. Add any different PlayStation, Xbox, Nintendo or other linked usernames you know so we can identify the right account.\n\nFor gifting, you may need to add the specific YeneLoot Epic account assigned to your order and wait {{hours}} hours. Finishing the waiting period does not guarantee delivery. Availability, existing ownership, region, Epic restrictions and seller-account limitations can affect fulfillment. YeneLoot confirms each order manually.\n\nNever share any gaming or email password, 2FA code or backup code on this website.",
  epicNameHelp:
    "Enter your Epic Games display name exactly as it appears on your Epic account.",
  linkedNamesDisclaimer:
    "Providing a PlayStation/Xbox username does not replace your Epic Games display name for Epic/Fortnite gifting.",
  identityConfirmationText:
    "I confirm that the usernames above are correct and belong to the account that should receive this order.",
  friendInstructions:
    "1. Copy the Epic username shown below.\n2. Open Epic Games or Fortnite.\n3. Send a friend request to this exact account.\n4. Return to this order page.\n5. Confirm that you sent the request and enter when you sent it.",
  friendRequestConfirmationText:
    "I have sent a friend request to the Epic account shown above.",
  giftConfirmationText:
    "I understand that Epic/Fortnite gifting may require a friendship waiting period and that the order cannot be fulfilled until the account is eligible.",
  giftProductNotice:
    "Epic/Fortnite gifting requirement: you may need to add our assigned Epic account and wait {{hours}} hours before eligible delivery. We confirm eligibility manually.",
  friendWaitingMessage:
    "Your friend request to {{seller}} has been recorded. Estimated eligibility: {{date}}. The configured waiting period is {{hours}} hours. YeneLoot will manually verify eligibility and availability before fulfillment; this is not a promised delivery time.",
  manualAssignmentMessage:
    "Your order is saved. Contact our team with your order number. We will check availability and assign one Epic account for you to add. Return to this order page for the exact username and next steps. Please wait for our confirmation before paying.",
  ethiopianAccountNoticeText:
    "This service is for Ethiopian Epic accounts. We confirm account eligibility manually. Your order and delivery conversation stay in your YeneLoot account.",
  ethiopianAccountConfirmationText:
    "I confirm the Epic account is Ethiopian and understand that payment and fulfillment are manually verified.",
  fortniteGiftingNoticeText:
    "Fortnite Item Shop gifts can be received on accounts of any region. We confirm friendship and gifting eligibility manually. Your order and delivery conversation stay in your YeneLoot account.",
};
const stamp = "2026-09-20T00:00:00.000Z";
export const identityDefaults: GamingIdentityPlatform[] = [
  ["EPIC", "Epic Games", "ExampleEpicName"],
  ["PLAYSTATION", "PlayStation / PSN", "ExamplePSNName"],
  ["XBOX", "Xbox / Gamertag", "ExampleGamertag"],
  ["NINTENDO", "Nintendo", "ExampleNintendoName"],
  ["STEAM", "Steam", "ExampleSteamName"],
  ["OTHER", "Other", "ExampleUsername"],
].map(([code, name, placeholder], i) => ({
  id: `identity-${code.toLowerCase()}`,
  code,
  name,
  placeholder,
  icon: "gamepad",
  isEnabled: true,
  sortOrder: i,
  createdAt: stamp,
  updatedAt: stamp,
}));
export const defaultFlags: RequirementFlags = {
  requireEpicUsername: true,
  allowPlayStationUsername: true,
  allowXboxUsername: true,
  allowNintendoUsername: true,
  allowAdditionalPlatformIdentities: true,
  requireFriendRequest: false,
  requireFriendshipWait: false,
  requireTelegramUsername: false,
  showGiftingWarning: false,
};
export const requirementDefaults: ProductRequirementConfig[] = [
  {
    ...defaultFlags,
    id: "requirements-epic",
    name: "Epic products",
    productType: "ALL",
    fulfillmentMode: null,
    productId: null,
    isEnabled: true,
    createdAt: stamp,
    updatedAt: stamp,
  },
  {
    ...defaultFlags,
    id: "requirements-gifts",
    name: "Epic and Fortnite gifting",
    productType: "ALL",
    fulfillmentMode: "EPIC_GIFT",
    productId: null,
    isEnabled: true,
    requireFriendRequest: true,
    requireFriendshipWait: true,
    showGiftingWarning: true,
    createdAt: stamp,
    updatedAt: stamp,
  },
];
export function upgradeEpicState(state: State): State {
  state.settings = { ...epicSettings, ...state.settings };
  state.identityPlatforms ??= structuredClone(identityDefaults);
  state.requirementConfigs ??= structuredClone(requirementDefaults);
  state.gamingIdentities ??= [];
  state.sellerAssignments ??= [];
  state.friendshipRequests ??= [];
  state.orderRequirements ??= [];
  state.sellerAccounts = state.sellerAccounts.map((a, i) => ({
    ...a,
    accountReference: a.accountReference ?? null,
    isEnabled: a.isEnabled ?? a.isActive,
    isActive: a.isEnabled ?? a.isActive,
    isPrimary: a.isPrimary ?? i === 0,
    priority: a.priority ?? 100 - i,
    status: a.status ?? (a.isActive ? "ACTIVE" : "DISABLED"),
    lastCheckedAt: a.lastCheckedAt ?? null,
    acceptNewOrders: a.acceptNewOrders ?? true,
    isHidden: a.isHidden ?? false,
    isDeleted: a.isDeleted ?? false,
  }));
  for (const o of state.orders) {
    if (!state.orderRequirements.some((r) => r.orderId === o.id))
      state.orderRequirements.push({
        ...defaultFlags,
        requireFriendRequest: o.fulfillmentMode === "EPIC_GIFT",
        requireFriendshipWait: o.fulfillmentMode === "EPIC_GIFT",
        showGiftingWarning: o.fulfillmentMode === "EPIC_GIFT",
        id: `requirements-${o.id}`,
        orderId: o.id,
        configId: null,
        friendshipWaitHours: state.settings.friendshipWaitHours,
        suggestedSellerAccountId: o.sellerAccountId,
        identityConfirmedAt: o.createdAt,
        createdAt: o.createdAt,
      });
    if (
      o.epicUsername &&
      !state.gamingIdentities.some((i) => i.orderId === o.id && i.isPrimary)
    )
      state.gamingIdentities.push({
        id: `identity-${o.id}`,
        orderId: o.id,
        platformId: "identity-epic",
        platformNameSnapshot: "Epic Games",
        customPlatformName: null,
        username: o.epicUsername,
        isPrimary: true,
        createdAt: o.createdAt,
      });
    if (
      o.sellerAccountId &&
      !state.friendshipRequests.some((r) => r.orderId === o.id)
    ) {
      const a = state.sellerAccounts.find((a) => a.id === o.sellerAccountId);
      if (!a) continue;
      state.friendshipRequests.push({
        id: `friendship-${o.id}`,
        orderId: o.id,
        sellerEpicAccountId: a.id,
        sellerDisplayNameSnapshot: a.displayName,
        customerEpicUsernameSnapshot: o.epicUsername,
        sentAt: o.friendRequestSentAt,
        estimatedEligibleAt: o.estimatedEligibilityAt,
        verifiedAt: o.friendshipVerifiedAt,
        status: o.friendshipVerifiedAt
          ? "VERIFIED"
          : o.friendRequestSentAt
            ? "WAITING"
            : "NOT_SENT",
        createdAt: o.createdAt,
        updatedAt: o.updatedAt,
      });
      state.sellerAssignments.push({
        id: `assignment-${o.id}`,
        orderId: o.id,
        previousSellerAccountId: null,
        newSellerAccountId: a.id,
        changedByAdminId: null,
        reason: "Migrated existing assignment",
        createdAt: o.createdAt,
      });
    }
  }
  return upgradeWorkflowState(state);
}
export function customerText(
  text: string,
  values: Record<string, string | number>,
) {
  return text.replace(/\{\{(\w+)\}\}/g, (_, key) =>
    String(values[key] ?? `{{${key}}}`),
  );
}
