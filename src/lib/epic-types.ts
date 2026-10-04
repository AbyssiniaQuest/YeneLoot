import type { Base, FulfillmentMode, OrderType } from "./types";
export type GamingIdentityPlatform = Base & {
  code: string;
  name: string;
  icon: string;
  placeholder: string;
  isEnabled: boolean;
  sortOrder: number;
};
export type OrderGamingIdentity = {
  id: string;
  orderId: string;
  platformId: string;
  platformNameSnapshot: string;
  customPlatformName: string | null;
  username: string;
  isPrimary: boolean;
  createdAt: string;
};
export type SellerEpicAccount = Base & {
  label: string;
  displayName: string;
  accountReference: string | null;
  region: string | null;
  notes: string | null;
  isEnabled: boolean;
  isActive: boolean;
  isPrimary: boolean;
  priority: number;
  status: "ACTIVE" | "PAUSED" | "UNAVAILABLE" | "MAINTENANCE" | "DISABLED";
  lastCheckedAt: string | null;
  acceptNewOrders: boolean;
  epicAccountId?: string | null;
  deviceId?: string | null;
  secret?: string | null;
  launcherAuth?: string | null;
  /**
   * Computed for browser/API output only (never stored): true when the bot has
   * device credentials. Credentials themselves are server-only.
   */
  hasCredentials?: boolean;
  vbucksBalance?: number | null;
  vbucksSyncedAt?: string | null;
  availableSlots?: number | null;
  usedSlots?: number | null;
  giftingSyncedAt?: string | null;
  nextRecoveryText?: string | null;
  friendsCount?: number | null;
  isHidden?: boolean | null;
  isDeleted?: boolean | null;
  activeGifts?: Array<{
    giftedAtMs: number;
    resetsAtMs: number;
    resetsAtFormatted: string;
    toAccountId?: string;
  }> | null;
};
export type SellerAccountAssignmentHistory = {
  id: string;
  orderId: string;
  previousSellerAccountId: string | null;
  newSellerAccountId: string;
  changedByAdminId: string | null;
  reason: string;
  createdAt: string;
};
export type EpicFriendshipRequest = Base & {
  orderId: string;
  sellerEpicAccountId: string;
  customerEpicUsernameSnapshot: string;
  sellerDisplayNameSnapshot: string;
  sentAt: string | null;
  estimatedEligibleAt: string | null;
  verifiedAt: string | null;
  status:
    | "NOT_SENT"
    | "SENT"
    | "WAITING"
    | "READY_FOR_CHECK"
    | "VERIFIED"
    | "FAILED"
    | "REPLACED";
};
export type RequirementFlags = {
  requireEpicUsername: boolean;
  allowPlayStationUsername: boolean;
  allowXboxUsername: boolean;
  allowNintendoUsername: boolean;
  allowAdditionalPlatformIdentities: boolean;
  requireFriendRequest: boolean;
  requireFriendshipWait: boolean;
  requireTelegramUsername: boolean;
  showGiftingWarning: boolean;
};
export type ProductRequirementConfig = Base &
  RequirementFlags & {
    name: string;
    productType: OrderType | "ALL";
    fulfillmentMode: FulfillmentMode | null;
    productId: string | null;
    isEnabled: boolean;
  };
export type OrderRequirementSnapshot = RequirementFlags & {
  id: string;
  orderId: string;
  configId: string | null;
  friendshipWaitHours: number;
  suggestedSellerAccountId: string | null;
  identityConfirmedAt: string;
  createdAt: string;
};
export type EpicState = {
  identityPlatforms: GamingIdentityPlatform[];
  gamingIdentities: OrderGamingIdentity[];
  sellerAssignments: SellerAccountAssignmentHistory[];
  friendshipRequests: EpicFriendshipRequest[];
  requirementConfigs: ProductRequirementConfig[];
  orderRequirements: OrderRequirementSnapshot[];
};
export type EpicSettings = {
  sellerAssignmentMode: "MANUAL" | "AUTO_ASSIGN";
  purchaseNoticeTitle: string;
  purchaseNoticeBody: string;
  epicNameHelp: string;
  linkedNamesDisclaimer: string;
  identityConfirmationText: string;
  friendInstructions: string;
  friendRequestConfirmationText: string;
  giftConfirmationText: string;
  giftProductNotice: string;
  friendWaitingMessage: string;
  manualAssignmentMessage: string;
  ethiopianAccountNoticeText: string;
  ethiopianAccountConfirmationText: string;
  fortniteGiftingNoticeText: string;
};
