import { z } from "zod";
import { epicSettings, defaultFlags } from "./epic-defaults";
const text = z.string().trim().max(4000),
  short = z.string().trim().max(200),
  id = short.min(1);
const base = { id, createdAt: z.string(), updatedAt: z.string() };
export const username = z
  .string()
  .trim()
  .min(3)
  .max(32)
  .regex(
    /^[\p{L}\p{N} _.-]+$/u,
    "Use your exact Epic display name (3–32 letters, numbers, spaces, _, . or -)",
  );
export const epicSettingFields = {
  ...(Object.fromEntries(
    Object.keys(epicSettings)
      .filter((k) => k !== "sellerAssignmentMode")
      .map((k) => [k, text.min(1)]),
  ) as Record<
    Exclude<keyof typeof epicSettings, "sellerAssignmentMode">,
    typeof text
  >),
  sellerAssignmentMode: z.enum(["MANUAL", "AUTO_ASSIGN"]),
};
const flagFields = Object.fromEntries(
  Object.keys(defaultFlags).map((k) => [k, z.boolean()]),
) as Record<keyof typeof defaultFlags, z.ZodBoolean>;
export const identityPlatformSchema = z
  .object({
    ...base,
    code: z.string().regex(/^[A-Z][A-Z0-9_]{1,39}$/),
    name: id,
    icon: short,
    placeholder: short,
    isEnabled: z.boolean(),
    sortOrder: z.number().int(),
  })
  .strict();
export const sellerSchema = z
  .object({
    ...base,
    label: id,
    displayName: username,
    accountReference: short.nullable(),
    region: z.string().trim().toUpperCase().max(10).nullable(),
    // Accepted for compatibility but ignored: `notes` holds bot credentials
    // in the hosted database, so the server always keeps the stored value.
    notes: text.nullable().optional(),
    isEnabled: z.boolean(),
    isActive: z.boolean(),
    isPrimary: z.boolean(),
    priority: z.number().int().min(-10000).max(10000),
    status: z.enum([
      "ACTIVE",
      "PAUSED",
      "UNAVAILABLE",
      "MAINTENANCE",
      "DISABLED",
    ]),
    lastCheckedAt: z.iso.datetime({ offset: true }).nullable(),
    acceptNewOrders: z.boolean(),
    epicAccountId: short.nullable().optional(),
    // deviceId / secret / launcherAuth are deliberately NOT accepted here:
    // credentials are only written by the Epic login flow (encrypted) and
    // this generic route (and its audit log) must never carry them.
    // Computed flag from the admin page; ignored on save.
    hasCredentials: z.boolean().optional(),
    vbucksBalance: z.number().int().nonnegative().nullable().optional(),
    vbucksSyncedAt: z.iso.datetime({ offset: true }).nullable().optional(),
    availableSlots: z.number().int().min(0).max(5).nullable().optional(),
    usedSlots: z.number().int().min(0).max(5).nullable().optional(),
    giftingSyncedAt: z.iso.datetime({ offset: true }).nullable().optional(),
    nextRecoveryText: text.nullable().optional(),
    friendsCount: z.number().int().min(0).nullable().optional(),
    isHidden: z.boolean().nullable().optional(),
    isDeleted: z.boolean().nullable().optional(),
  })
  .strict();
export const requirementSchema = z
  .object({
    ...base,
    ...flagFields,
    name: id,
    productType: z.enum(["ALL", "GAME", "FORTNITE_GIFT", "VBUCKS_SERVICE"]),
    fulfillmentMode: z
      .enum(["MANUAL", "EPIC_GIFT", "ACCOUNT_SERVICE", "OTHER"])
      .nullable(),
    productId: id.nullable(),
    isEnabled: z.boolean(),
  })
  .strict()
  .refine(
    (r) => !r.requireFriendshipWait || r.requireFriendRequest,
    "A friendship wait requires a friend request",
  );
export const linkedIdentitySchema = z
  .object({
    platformId: id,
    username: z
      .string()
      .trim()
      .min(1)
      .max(64)
      .regex(
        /^[\p{L}\p{N} _ .@#-]+$/u,
        "Use a gaming username without links or control characters",
      ),
    customPlatformName: z
      .string()
      .trim()
      .max(100)
      .regex(
        /^[\p{L}\p{N} ._&()+-]*$/u,
        "Use a plain platform name without links or line breaks",
      )
      .optional(),
  })
  .strict();
