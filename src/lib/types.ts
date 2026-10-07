import type { WorkflowState, WorkflowSettings } from "./workflow-types";
import type { EpicSettings, EpicState, SellerEpicAccount } from "./epic-types";
export type Role =
  | "SUPER_ADMIN"
  | "ADMIN"
  | "CATALOG_MANAGER"
  | "ORDER_MANAGER"
  | "CONTENT_MANAGER";
export type FulfillmentMode =
  "MANUAL" | "EPIC_GIFT" | "ACCOUNT_SERVICE" | "OTHER";
export type OrderType = "GAME" | "FORTNITE_GIFT" | "VBUCKS_SERVICE";
export type RoundingMode = "NEAREST" | "UP" | "DOWN";
export type Base = { id: string; createdAt: string; updatedAt: string };
export type Platform = Base & {
  groupName?: string;
  adapter?: "epic" | "manual";
  priceTtlSeconds?: number;
  detailTtlSeconds?: number;
  sortOrder?: number;
  code: string;
  name: string;
  isEnabled: boolean;
};
export type SystemRequirement = {
  type: "MINIMUM" | "RECOMMENDED";
  os?: string;
  processor?: string;
  memory?: string;
  graphics?: string;
  storage?: string;
  additionalNotes?: string;
};
export type Game = Base & {
  platformId: string;
  externalId: string;
  slug: string;
  title: string;
  aliases: string[];
  shortDescription: string;
  description: string;
  publisher: string;
  developer: string;
  releaseDate: string;
  genres: string[];
  tags: string[];
  keywords: string[];
  coverImage: string;
  cardImage?: string;
  heroImage: string;
  screenshots: string[];
  sourceUrl: string;
  originalUsdPrice: number;
  saleUsdPrice: number | null;
  discountPercent: number;
  discountStartsAt: string | null;
  discountEndsAt: string | null;
  isFree: boolean;
  isVisible: boolean;
  isApproved: boolean;
  isFeatured: boolean;
  featuredOrder: number;
  featuredStartsAt: string | null;
  featuredEndsAt: string | null;
  isTopSeller: boolean;
  isSupported: boolean;
  isBlocked: boolean;
  manualEtbPrice: number | null;
  manualPriceUpdatedAt: string | null;
  manualPriceReason: string;
  lastSourceOriginalUsd: number;
  lastSourceSaleUsd: number | null;
  lastSyncedAt: string;
  sourceCurrency?: string;
  lastMetadataFetchedAt?: string;
  lastPriceCheckedAt?: string;
  syncStatus: string;
  fulfillmentMode: FulfillmentMode | null;
  fulfillmentInstructions: string;
  requirements: SystemRequirement[];
  contentSyncedAt?: string | null;
  contentLocked?: boolean;
  providerModifiedAt?: string | null;
};
export type PricingRule = Base & {
  name: string;
  description: string;
  priority: number;
  isEnabled: boolean;
  platformId: string | null;
  gameId: string | null;
  minimumUsd: number | null;
  maximumUsd: number | null;
  discountRequired: boolean | null;
  genreFilter: string | null;
  publisherFilter: string | null;
  pricingMethod:
    | "PERCENTAGE"
    | "MULTIPLIER"
    | "FIXED_ETB_MARKUP"
    | "FIXED_ETB_PRICE"
    | "COMBINED";
  percentageMarkup: number | null;
  multiplier: number | null;
  fixedEtbMarkup: number | null;
  fixedEtbPrice: number | null;
  minimumFinalEtb: number | null;
  maximumFinalEtb: number | null;
  roundingMode: RoundingMode;
  roundingIncrement: number;
  validFrom: string | null;
  validUntil: string | null;
  createdBy: string;
  /**
   * Optional (PERCENTAGE rules only). Empty or 0 = no floor, so a rule saved
   * before these fields existed prices exactly as it always did.
   * profit = max(cost × percentageMarkup %, minimumProfitEtb).
   */
  minimumProfitEtb?: number | null;
  /** Epic Rewards passed on to the customer: price = cost + profit − cost × cashback %. */
  cashbackPercent?: number | null;
  /** A scheduled cashback ("X% from A to B"); the normal % applies outside it. */
  cashbackPromoPercent?: number | null;
  cashbackPromoFrom?: string | null;
  cashbackPromoUntil?: string | null;
};
export type Settings = WorkflowSettings &
  EpicSettings & {
    customerEmailRequired: boolean;
    customerGoogleEnabled: boolean;
    chatAllowClosedReplies: boolean;
    paymentWindowMinutes?: number;
    paymentSubmissionLimit?: number;
    /**
     * Payments up to this many ETB that Verify.ET matched exactly are approved
     * without a person. 0 (the default) keeps every approval manual.
     */
    autoApprovePaymentLimitEtb?: number;
    /**
     * An upstream price drop larger than this many percent (against the last
     * verified price) is not applied automatically; staff review it first.
     * Default 60. No admin UI yet.
     */
    priceDropReviewPercent?: number;
    supportTelegramUsername?: string;
    supportDiscordUsername?: string;
    storeName: string;
    shortName: string;
    logoUrl: string;
    faviconUrl: string;
    accentColor: string;
    timezone: string;
    currency: "ETB";
    defaultSeoTitle: string;
    defaultSeoDescription: string;
    maintenanceMode: boolean;
    catalogMode: "ALL_IMPORTED" | "APPROVED_ONLY";
    orderPrefix: string;
    usdToEtbRate: number;
    roundingMode: RoundingMode;
    roundingIncrement: number;
    etbPer100Vbucks: number;
    friendshipWaitHours: number;
    giftingPolicyText: string;
    regionalWarningText: string;
    giftLimitWarningThreshold: number;
    giftingPolicyEnabled: boolean;
    regionPolicy:
      "ETHIOPIA_ONLY" | "ALLOW_LIST" | "BLOCK_LIST" | "ALL_WITH_WARNING";
    regionList: string[];
    phoneField: "DISABLED" | "OPTIONAL" | "REQUIRED";
    emailField: "DISABLED" | "OPTIONAL" | "REQUIRED";
    regionField: "DISABLED" | "OPTIONAL" | "REQUIRED";
    defaultFulfillmentMode: FulfillmentMode;
    manualInstructions: string;
    vbucksInstructions: string;
  };
export type VbucksPackage = Base & {
  name: string;
  vbucksAmount: number;
  etbPrice: number;
  image: string;
  description: string;
  isVisible: boolean;
  sortOrder: number;
};
export type ShopItem = Base & {
  externalId: string;
  name: string;
  image: string;
  type: string;
  rarity: string;
  category: string;
  section: string;
  vbucksAmount: number;
  bundleDetails: string;
  isGiftable: boolean;
  /** When the item leaves the Item Shop (ISO). Absent on snapshots saved before the feed's leave date was kept. */
  outDate?: string | null;
};
export type ShopExclusion = Base & {
  externalItemId: string | null;
  category: string | null;
  section: string | null;
  reason: string;
  isActive: boolean;
};
export type SellerAccount = SellerEpicAccount;
export type PaymentMethod = Base & {
  verificationProvider?: "MANUAL" | "HTTP" | "VERIFY_ET";
  referenceNamespace?: string;
  verificationReceiverIdentifier?: string;
  verificationBank?: string;
  name: string;
  accountName: string;
  accountIdentifier: string;
  instructions: string;
  icon: string;
  isEnabled: boolean;
  sortOrder: number;
};
export type ContactMethod = Base & {
  type:
    | "TELEGRAM"
    | "WHATSAPP"
    | "PHONE"
    | "EMAIL"
    | "FACEBOOK"
    | "INSTAGRAM"
    | "TIKTOK"
    | "DISCORD"
    | "OTHER";
  label: string;
  value: string;
  url: string;
  icon: string;
  isEnabled: boolean;
  isPrimary: boolean;
  sortOrder: number;
};
export const ORDER_STATUSES = [
  "NEW",
  "WAITING_FOR_CUSTOMER",
  "WAITING_FOR_FRIENDSHIP",
  "READY_FOR_VERIFICATION",
  "PAYMENT_PENDING",
  "PAYMENT_REVIEW",
  "AUTO_VERIFIED_AWAITING_ADMIN",
  "MANUAL_REVIEW",
  "PAID",
  "QUEUED",
  "PROCESSING",
  "COMPLETED",
  "CANCELLED",
  "FAILED",
  "REFUND_REQUIRED",
  "REFUND_PROCESSING",
  "REFUNDED",
] as const;
export type OrderStatus = (typeof ORDER_STATUSES)[number];
export type Order = Base & {
  orderNumber: string;
  orderType: OrderType;
  status: OrderStatus;
  platformId: string;
  productId: string;
  externalProductId: string;
  productTitleSnapshot: string;
  productImageSnapshot: string;
  sourceUsdSnapshot: number | null;
  sourceVbucksSnapshot: number | null;
  shopSnapshotId?: string;
  /** When the offer this order was priced on ends: the Item Shop leave time, or a game's sale end. */
  itemLeavesAt?: string | null;
  /** Earliest time the gift can be delivered (friendship wait and bot capacity included), as last computed. */
  deliverableAt?: string | null;
  etbTotal: number;
  pricingRuleIdSnapshot: string | null;
  exchangeRateSnapshot: number;
  sourceCostEtbSnapshot: number | null;
  epicUsername: string;
  telegramUsername: string;
  customerId?: string | null;
  supportContactId?: string | null;
  supportTelegramUsernameSnapshot?: string | null;
  supportContactLabelSnapshot?: string | null;
  phone: string | null;
  email: string | null;
  customerRegion: string | null;
  friendRequestSentAt: string | null;
  estimatedEligibilityAt: string | null;
  friendshipVerifiedAt: string | null;
  paymentMethodId: string | null;
  paymentSession?: {
    methodId: string;
    methodName: string;
    verificationProvider: "MANUAL" | "HTTP" | "VERIFY_ET";
    accountName: string;
    accountIdentifier: string;
    instructions: string;
    referenceNamespace: string;
    receiverIdentifier: string;
    bank: string;
    amountEtb: number;
    startedAt: string;
    expiresAt: string;
  };
  paymentStatus:
    | "NOT_SUBMITTED"
    | "PENDING"
    | "VERIFIED"
    | "REJECTED"
    | "REFUNDED"
    | "AUTO_VERIFIED_AWAITING_ADMIN"
    | "MANUAL_REVIEW";
  paymentReference: string | null;
  fulfillmentMode: FulfillmentMode;
  fulfillmentStatus:
    "NOT_READY" | "WAITING" | "READY" | "PROCESSING" | "DELIVERED" | "FAILED";
  sellerAccountId: string | null;
  customerNotes: string;
  adminNotes: string;
  refundStatus: string;
  failureReason: string;
  completedAt: string | null;
  cancelledAt: string | null;
  idempotencyKey: string;
  accessTokenHash: string;
};
export type Refund = Base & {
  orderId: string;
  amountEtb: number;
  reason: string;
  paymentMethodId: string | null;
  reference: string;
  status: "PENDING" | "PROCESSING" | "COMPLETED" | "REJECTED";
  createdBy: string;
  completedAt: string | null;
};
export type ProofItem = Base & {
  imageUrl: string;
  thumbnailUrl: string;
  caption: string;
  orderId: string | null;
  isApproved: boolean;
  isVisible: boolean;
  sortOrder: number;
  createdBy: string;
};
export type ContentBlock = Base & {
  key: string;
  title: string;
  body: string;
  isEnabled: boolean;
  updatedBy: string;
};
export type Staff = Base & {
  email: string;
  role: Role;
  isActive: boolean;
  displayName: string;
};
export type AuditLog = {
  id: string;
  adminId: string;
  action: string;
  entityType: string;
  entityId: string;
  beforeJson: unknown;
  afterJson: unknown;
  createdAt: string;
};
export type SourcePriceChange = {
  id: string;
  gameId: string;
  oldOriginalUsd: number;
  newOriginalUsd: number;
  oldSaleUsd: number | null;
  newSaleUsd: number | null;
  detectedAt: string;
  reviewStatus: string;
  reviewedBy: string | null;
  reviewedAt: string | null;
};
export type SyncJob = {
  providerId?: string;
  mode?: "FULL" | "INCREMENTAL";
  modifiedSince?: string | null;
  id: string;
  startedAt: string;
  completedAt: string | null;
  status: string;
  itemsProcessed: number;
  pagesFetched?: number;
  offersReceived?: number;
  duplicatesSkipped?: number;
  failedProducts?: number;
  filteredProducts?: number;
  sourceTotal?: number;
  itemsCreated: number;
  itemsUpdated: number;
  priceChangesFound: number;
  errorCount: number;
  error: string;
  cursor?: string | null;
  requestedBy?: string;
  batchAttempts?: number;
  nextAttemptAt?: string;
  leaseToken?: string | null;
  leaseUntil?: string | null;
};
export type GiftFulfillment = {
  id: string;
  orderId: string;
  sellerAccountId: string;
  giftedAt: string;
  fulfillmentType: FulfillmentMode;
};
export type OrderHistory = {
  id: string;
  orderId: string;
  previousStatus: string;
  newStatus: string;
  adminId: string;
  note: string;
  createdAt: string;
};
export type State = import("./portal-types").PortalState &
  WorkflowState &
  EpicState & {
    settings: Settings;
    platforms: Platform[];
    games: Game[];
    pricingRules: PricingRule[];
    packages: VbucksPackage[];
    shopItems: ShopItem[];
    exclusions: ShopExclusion[];
    sellerAccounts: SellerAccount[];
    paymentMethods: PaymentMethod[];
    contactMethods: ContactMethod[];
    orders: Order[];
    refunds: Refund[];
    proofs: ProofItem[];
    content: ContentBlock[];
    staff: Staff[];
    auditLogs: AuditLog[];
    priceChanges: SourcePriceChange[];
    syncJobs: SyncJob[];
    giftFulfillments: GiftFulfillment[];
    orderHistory: OrderHistory[];
    shopHealth: { status: string; lastUpdated: string; error: string; snapshotId?: string; snapshotResetAt?: string; lastCheckedAt?: string };
  };
export type Collection = Exclude<keyof State, "settings" | "shopHealth">;
