import {
  epicSettingFields,
  sellerSchema,
  identityPlatformSchema,
  requirementSchema,
  linkedIdentitySchema,
  username,
} from "./epic-validation";
import { z } from "zod";
const text = z.string().trim().max(4000),
  short = z.string().trim().max(200),
  nonempty = short.min(1),
  nullableId = short.nullable();
const money = z.number().finite().min(0).max(100000000);
const nullableMoney = money.nullable();
const date = z.iso.datetime({ offset: true }).nullable();
const array = z.array(short).max(100);
const url = z
  .string()
  .max(2048)
  .refine(
    (v) =>
      !v || (/^https:\/\//.test(v) && !v.includes("@")) || /^\/(?!\/)/.test(v),
    "Use HTTPS or a local image path",
  );
const mode = z.enum(["MANUAL", "EPIC_GIFT", "ACCOUNT_SERVICE", "OTHER"]);
const base = { id: nonempty, createdAt: z.string(), updatedAt: z.string() };
export const gameSchema = z
  .object({
    ...base,
    platformId: nonempty,
    externalId: nonempty,
    slug: z.string().regex(/^[a-z0-9]+(?:-+[a-z0-9]+)*$/),
    title: nonempty,
    aliases: array,
    shortDescription: text,
    description: z.string().trim().max(30000),
    publisher: short,
    developer: short,
    releaseDate: short,
    genres: array,
    tags: array,
    keywords: array,
    coverImage: url,
    cardImage: url.optional(),
    heroImage: url,
    screenshots: z.array(url).max(30),
    sourceUrl: url,
    originalUsdPrice: money,
    saleUsdPrice: nullableMoney,
    discountPercent: z.number().min(0).max(100),
    discountStartsAt: date,
    discountEndsAt: date,
    isFree: z.boolean(),
    isVisible: z.boolean(),
    isApproved: z.boolean(),
    isFeatured: z.boolean(),
    featuredOrder: z.number().int(),
    featuredStartsAt: date,
    featuredEndsAt: date,
    isTopSeller: z.boolean(),
    isSupported: z.boolean(),
    isBlocked: z.boolean(),
    manualEtbPrice: money.positive().nullable(),
    manualPriceUpdatedAt: date,
    manualPriceReason: text,
    lastSourceOriginalUsd: money,
    lastSourceSaleUsd: nullableMoney,
    lastSyncedAt: z.string(),
    sourceCurrency: z.string().length(3).optional(),
    lastMetadataFetchedAt: z.string().optional(),
    lastPriceCheckedAt: z.string().optional(),
    syncStatus: short,
    fulfillmentMode: mode.nullable(),
    fulfillmentInstructions: text,
    contentSyncedAt: date.optional(),
    providerModifiedAt: date.optional(),
    contentLocked: z.boolean().optional(),
    requirements: z
      .array(
        z
          .object({
            type: z.enum(["MINIMUM", "RECOMMENDED"]),
            os: short.optional(),
            processor: short.optional(),
            memory: short.optional(),
            graphics: short.optional(),
            storage: short.optional(),
            additionalNotes: text.optional(),
          })
          .strict(),
      )
      .max(2),
  })
  .strict()
  .refine(
    (g) => g.saleUsdPrice === null || g.saleUsdPrice <= g.originalUsdPrice,
    "Sale cannot exceed original price",
  );
export const pricingRuleSchema = z
  .object({
    ...base,
    name: nonempty,
    description: text,
    priority: z.number().int().min(-10000).max(10000),
    isEnabled: z.boolean(),
    platformId: nullableId,
    gameId: nullableId,
    minimumUsd: nullableMoney,
    maximumUsd: nullableMoney,
    discountRequired: z.boolean().nullable(),
    genreFilter: nullableId,
    publisherFilter: nullableId,
    pricingMethod: z.enum([
      "PERCENTAGE",
      "MULTIPLIER",
      "FIXED_ETB_MARKUP",
      "FIXED_ETB_PRICE",
      "COMBINED",
    ]),
    percentageMarkup: z.number().min(-99).max(1000).nullable(),
    multiplier: z.number().positive().max(100).nullable(),
    fixedEtbMarkup: z.number().min(-1000000).max(1000000).nullable(),
    fixedEtbPrice: money.positive().nullable(),
    minimumFinalEtb: nullableMoney,
    maximumFinalEtb: nullableMoney,
    roundingMode: z.enum(["NEAREST", "UP", "DOWN"]),
    roundingIncrement: z.union([
      z.literal(1),
      z.literal(5),
      z.literal(10),
      z.literal(50),
      z.literal(100),
    ]),
    validFrom: date,
    validUntil: date,
    createdBy: short,
    minimumProfitEtb: nullableMoney.optional(),
    cashbackPercent: z.number().min(0).max(50).nullable().optional(),
    cashbackPromoPercent: z.number().min(0).max(50).nullable().optional(),
    cashbackPromoFrom: date.optional(),
    cashbackPromoUntil: date.optional(),
  })
  .strict()
  .superRefine((r, ctx) => {
    if (
      r.pricingMethod !== "PERCENTAGE" &&
      ((r.minimumProfitEtb ?? 0) > 0 ||
        (r.cashbackPercent ?? 0) > 0 ||
        r.cashbackPromoPercent != null)
    )
      ctx.addIssue({
        code: "custom",
        message:
          "Minimum profit and cashback only work with the percentage method",
      });
    if (
      r.cashbackPromoPercent != null &&
      (!r.cashbackPromoFrom || !r.cashbackPromoUntil)
    )
      ctx.addIssue({
        code: "custom",
        message: "A scheduled cashback needs a start and an end date",
      });
    if (
      r.cashbackPromoFrom &&
      r.cashbackPromoUntil &&
      r.cashbackPromoFrom >= r.cashbackPromoUntil
    )
      ctx.addIssue({
        code: "custom",
        message: "The cashback end must follow its start",
      });
    if (
      r.minimumUsd !== null &&
      r.maximumUsd !== null &&
      r.minimumUsd > r.maximumUsd
    )
      ctx.addIssue({
        code: "custom",
        message: "Minimum USD cannot exceed maximum USD",
      });
    if (
      r.minimumFinalEtb !== null &&
      r.maximumFinalEtb !== null &&
      r.minimumFinalEtb > r.maximumFinalEtb
    )
      ctx.addIssue({
        code: "custom",
        message: "Minimum final price cannot exceed maximum",
      });
    if (r.validFrom && r.validUntil && r.validFrom >= r.validUntil)
      ctx.addIssue({ code: "custom", message: "Rule end must follow start" });
    const required = {
      PERCENTAGE: "percentageMarkup",
      MULTIPLIER: "multiplier",
      FIXED_ETB_MARKUP: "fixedEtbMarkup",
      FIXED_ETB_PRICE: "fixedEtbPrice",
      COMBINED: null,
    }[r.pricingMethod];
    if (required && r[required as keyof typeof r] === null)
      ctx.addIssue({ code: "custom", message: `${required} is required` });
  });
const roundingIncrement = z.union([
  z.literal(1),
  z.literal(5),
  z.literal(10),
  z.literal(50),
  z.literal(100),
]);
/** What the "Epic games pricing" card sends. A 0% profit margin is allowed. */
export const epicCardSchema = z
  .object({
    percentageMarkup: z.number().finite().min(0).max(1000),
    minimumProfitEtb: z.number().finite().min(0).max(1000000),
    cashbackPercent: z.number().finite().min(0).max(50),
    promo: z
      .object({
        percent: z.number().finite().min(0).max(50),
        from: z.iso.datetime({ offset: true }),
        until: z.iso.datetime({ offset: true }),
      })
      .strict()
      .refine((p) => p.from < p.until, "The cashback end must follow its start")
      .nullable(),
    roundingMode: z.enum(["NEAREST", "UP", "DOWN"]),
    roundingIncrement,
    isEnabled: z.boolean(),
  })
  .strict();
export const settingsSchema = z
  .object({
    ...epicSettingFields,
    approvalValidityHours: z.number().int().min(1).max(168),
    approvalPendingText: text.min(1),
    approvalApprovedText: text.min(1),
    cartIntroText: text.min(1),
    customerEmailRequired: z.boolean().default(false),
    customerGoogleEnabled: z.boolean().default(false),
    chatAllowClosedReplies: z.boolean().default(false),
    paymentWindowMinutes: z.number().int().min(5).max(1440).default(60),
    paymentSubmissionLimit: z.number().int().min(1).max(20).default(5),
    autoApprovePaymentLimitEtb: z.number().int().min(0).max(1000000).default(0),
    priceDropReviewPercent: z.number().min(1).max(100).default(60),
    supportTelegramUsername: z.string().trim().max(100).optional().default(""),
    supportDiscordUsername: z.string().trim().max(100).optional().default(""),
    storeName: nonempty,
    shortName: nonempty,
    logoUrl: url,
    faviconUrl: url,
    accentColor: z.string().regex(/^#[0-9a-fA-F]{6}$/),
    timezone: short.refine((v) => {
      try {
        new Intl.DateTimeFormat("en", { timeZone: v });
        return true;
      } catch {
        return false;
      }
    }, "Invalid timezone"),
    currency: z.literal("ETB"),
    defaultSeoTitle: nonempty,
    defaultSeoDescription: text,
    maintenanceMode: z.boolean(),
    catalogMode: z.enum(["ALL_IMPORTED", "APPROVED_ONLY"]),
    orderPrefix: z.string().regex(/^[A-Z0-9]{1,10}$/),
    usdToEtbRate: money.positive(),
    roundingMode: z.enum(["NEAREST", "UP", "DOWN"]),
    roundingIncrement: z.union([
      z.literal(1),
      z.literal(5),
      z.literal(10),
      z.literal(50),
      z.literal(100),
    ]),
    etbPer100Vbucks: money.positive(),
    friendshipWaitHours: z.number().min(0).max(720),
    giftingPolicyText: text,
    regionalWarningText: text,
    giftLimitWarningThreshold: z.number().int().min(1).max(100),
    giftingPolicyEnabled: z.boolean(),
    regionPolicy: z.enum([
      "ETHIOPIA_ONLY",
      "ALLOW_LIST",
      "BLOCK_LIST",
      "ALL_WITH_WARNING",
    ]),
    regionList: array,
    phoneField: z.enum(["DISABLED", "OPTIONAL", "REQUIRED"]),
    emailField: z.enum(["DISABLED", "OPTIONAL", "REQUIRED"]),
    regionField: z.enum(["DISABLED", "OPTIONAL", "REQUIRED"]),
    defaultFulfillmentMode: mode,
    manualInstructions: text,
    vbucksInstructions: text,
  })
  .strict();
export const entitySchemas = {
  games: gameSchema,
  pricingRules: pricingRuleSchema,
  packages: z
    .object({
      ...base,
      name: nonempty,
      vbucksAmount: z.number().int().positive(),
      etbPrice: money.positive(),
      image: url,
      description: text,
      isVisible: z.boolean(),
      sortOrder: z.number().int(),
    })
    .strict(),
  sellerAccounts: sellerSchema,
  identityPlatforms: identityPlatformSchema,
  requirementConfigs: requirementSchema,
  exclusions: z
    .object({
      ...base,
      externalItemId: nullableId,
      category: nullableId,
      section: nullableId,
      reason: text,
      isActive: z.boolean(),
    })
    .strict()
    .refine(
      (x) => x.externalItemId || x.category || x.section,
      "Choose an item, category, or section",
    ),
  paymentMethods: z
    .object({
      verificationProvider: z.enum(["MANUAL", "HTTP", "VERIFY_ET"]).optional(),
      referenceNamespace: z
        .string()
        .regex(/^[a-zA-Z0-9_-]{1,50}$/)
        .optional(),
      verificationReceiverIdentifier: z.string().max(150).optional(),
      verificationBank: z.string().regex(/^[a-z][a-z0-9_-]{1,30}$/).optional(),
      ...base,
      name: nonempty,
      accountName: nonempty,
      accountIdentifier: nonempty,
      instructions: text,
      icon: short,
      isEnabled: z.boolean(),
      sortOrder: z.number().int(),
    })
    .strict()
    .superRefine((method, context) => {
      if (method.verificationProvider === "MANUAL" || !method.verificationProvider) return;
      if (!method.referenceNamespace?.trim())
        context.addIssue({
          code: "custom",
          path: ["referenceNamespace"],
          message: "Reference namespace is required for automatic verification",
        });
      if (!method.verificationReceiverIdentifier?.trim())
        context.addIssue({
          code: "custom",
          path: ["verificationReceiverIdentifier"],
          message: "Verification receiver identifier is required for automatic verification",
        });
      if (method.verificationProvider === "VERIFY_ET" && !method.verificationBank?.trim())
        context.addIssue({ code: "custom", path: ["verificationBank"], message: "Bank or wallet is required for Verify.ET" });
      if (method.verificationProvider === "VERIFY_ET" && method.verificationBank === "telebirr" &&
        !/^(?:0?9\d{8}|\+?2519\d{8})$/.test((method.verificationReceiverIdentifier || "").replace(/[\s-]/g, "")))
        context.addIssue({ code: "custom", path: ["verificationReceiverIdentifier"], message: "Enter a valid Telebirr receiving phone number" });
    }),
  contactMethods: z
    .object({
      ...base,
      type: z.enum([
        "TELEGRAM",
        "WHATSAPP",
        "PHONE",
        "EMAIL",
        "FACEBOOK",
        "INSTAGRAM",
        "TIKTOK",
        "DISCORD",
        "OTHER",
      ]),
      label: nonempty,
      value: nonempty,
      url,
      icon: short,
      isEnabled: z.boolean(),
      isPrimary: z.boolean(),
      sortOrder: z.number().int(),
    })
    .strict()
    .superRefine((c, ctx) => {
      if (c.type === "TELEGRAM" && !/^@?[a-zA-Z0-9_]{5,32}$/.test(c.value))
        ctx.addIssue({ code: "custom", message: "Invalid Telegram username" });
      if (c.type === "EMAIL" && !z.email().safeParse(c.value).success)
        ctx.addIssue({ code: "custom", message: "Invalid email address" });
      if (
        ["OTHER", "FACEBOOK", "INSTAGRAM", "TIKTOK"].includes(c.type) &&
        !c.url.startsWith("https://")
      )
        ctx.addIssue({
          code: "custom",
          message: "An HTTPS contact URL is required",
        });
    }),
  content: z
    .object({
      ...base,
      key: z.string().regex(/^[a-z0-9-]+$/),
      title: nonempty,
      body: text.max(50000),
      isEnabled: z.boolean(),
      updatedBy: short,
    })
    .strict(),
  proofs: z
    .object({
      ...base,
      imageUrl: url,
      thumbnailUrl: url,
      caption: text,
      orderId: nullableId,
      isApproved: z.boolean(),
      isVisible: z.boolean(),
      sortOrder: z.number().int(),
      createdBy: short,
    })
    .strict()
    .refine(
      (p) => !p.isApproved || Boolean(p.imageUrl),
      "Upload an image before approval",
    ),
  staff: z
    .object({
      ...base,
      email: z.email(),
      role: z.enum([
        "SUPER_ADMIN",
        "ADMIN",
        "CATALOG_MANAGER",
        "ORDER_MANAGER",
        "CONTENT_MANAGER",
      ]),
      isActive: z.boolean(),
      displayName: nonempty,
    })
    .strict(),
  platforms: z
    .object({
      ...base,
      code: nonempty,
      name: nonempty,
      isEnabled: z.boolean(),
      groupName: z.string().trim().min(1).max(60).optional(),
      adapter: z.enum(["epic", "manual"]).optional(),
      priceTtlSeconds: z.number().int().min(60).max(86400).optional(),
      detailTtlSeconds: z.number().int().min(300).max(604800).optional(),
      sortOrder: z.number().int().min(0).max(1000).optional(),
    })
    .strict(),
};
export type EditableCollection = keyof typeof entitySchemas;
export const checkoutSchema = z
  .object({
    expectedTotal: z.number().finite().positive().optional(),
    orderType: z.enum(["GAME", "FORTNITE_GIFT", "VBUCKS_SERVICE"]),
    productId: nonempty,
    epicUsername: z.union([username, z.literal("")]),
    linkedIdentities: z.array(linkedIdentitySchema).max(20).optional(),
    identityConfirmed: z.boolean().optional(),
    giftConfirmed: z.boolean().optional(),
    telegramUsername: z
      .string()
      .trim()
      .regex(/^(@?[a-zA-Z0-9_]{5,32})?$/, "Enter a valid Telegram username"),
    phone: z.string().max(30).optional(),
    email: z.union([z.email(), z.literal("")]).optional(),
    customerRegion: z.string().max(2).optional(),
    friendRequestSentAt: z
      .union([z.iso.datetime({ offset: true }), z.literal("")])
      .optional(),
    sellerAccountId: z.string().max(100).optional(),
    paymentMethodId: z.string().max(100).optional(),
    customerNotes: z.string().max(1000).optional(),
    acceptedPolicy: z.boolean(),
    idempotencyKey: z.uuid(),
    website: z.string().max(0).optional(),
  })
  .strict();
export type CheckoutInput = z.infer<typeof checkoutSchema>;
export const orderActionSchema = z
  .object({
    orderId: nonempty,
    action: z.enum([
      "approve-availability",
      "decline-availability",
      "reuse-friendship",
      "verify-payment",
      "reject-payment",
      "pending-payment",
      "verify-friendship",
      "record-friendship",
      "assign-seller",
      "processing",
      "complete",
      "cancel",
      "fail",
      "status",
      "note",
      "refund",
      "process-refund",
      "complete-refund",
      "reject-refund",
    ]),
    note: text.optional(),
    sellerAccountId: short.optional(),
    confirmReassignment: z.boolean().optional(),
    confirmed: z.boolean().optional(),
    relationshipId: short.optional(),
    status: short.optional(),
    amount: money.positive().optional(),
    reason: short.optional(),
    reference: short.optional(),
    refundId: short.optional(),
    friendRequestSentAt: z.string().optional(),
  })
  .strict();
