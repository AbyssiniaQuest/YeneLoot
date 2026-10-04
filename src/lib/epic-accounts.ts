import type { SellerEpicAccount } from "./epic-types";

// The hosted `seller_epic_accounts` table only has the original columns
// (status, isEnabled, isActive, isPrimary, acceptNewOrders, notes, ...).
// Everything else about a bot (credentials, sync metrics, hidden/deleted
// flags) is persisted as JSON inside `notes`, so that JSON must be rebuilt
// whenever one of those fields changes or the change is silently lost.

export type SellerAccountLike = Pick<
  SellerEpicAccount,
  "isEnabled" | "status" | "acceptNewOrders"
> & { isDeleted?: boolean | null; isHidden?: boolean | null };

/** Accounts an admin still manages (soft-deleted ones are archived). */
export const isLiveSellerAccount = (a: { isDeleted?: boolean | null }) =>
  a.isDeleted !== true;

/**
 * A bot customers may be told to add and that can receive new orders.
 * Hiding or deleting an account flips the persisted columns this checks, so
 * the result is identical on every server and after every reload.
 */
export const isCustomerVisibleBot = (a: SellerAccountLike) =>
  a.isDeleted !== true &&
  a.isHidden !== true &&
  a.isEnabled === true &&
  a.status === "ACTIVE" &&
  a.acceptNewOrders !== false;

const isSealed = (value: unknown) =>
  typeof value === "string" && value.startsWith("enc:");

/**
 * The JSON stored in `notes` for an account, including hidden/deleted flags.
 *
 * Credentials must already be ciphertext (`enc:...`); this refuses to write
 * plaintext. Server code should call `sealedSellerNotes()` from
 * `@/server/epic/credential-vault`, which seals the account first.
 */
export function sellerNotes(
  a: Partial<SellerEpicAccount>,
  extra: Record<string, unknown> = {},
) {
  for (const field of ["deviceId", "secret", "launcherAuth"] as const)
    if (a[field] && !isSealed(a[field]))
      throw new Error(
        `Refusing to persist the Epic ${field} as plaintext; seal it with the credential vault first`,
      );
  return JSON.stringify({
    epicAccountId: a.epicAccountId || a.accountReference || null,
    deviceId: a.deviceId ?? null,
    secret: a.secret ?? null,
    launcherAuth: a.launcherAuth ?? null,
    vbucksBalance: a.vbucksBalance ?? null,
    vbucksSyncedAt: a.vbucksSyncedAt ?? null,
    availableSlots: a.availableSlots ?? null,
    usedSlots: a.usedSlots ?? null,
    giftingSyncedAt: a.giftingSyncedAt ?? null,
    nextRecoveryText: a.nextRecoveryText ?? null,
    friendsCount: a.friendsCount ?? null,
    activeGifts: a.activeGifts ?? null,
    isHidden: a.isHidden === true,
    isDeleted: a.isDeleted === true,
    ...extra,
  });
}

/** True when the account has a stored device id and secret (any format). */
export function hasEpicCredentials(
  a: Pick<SellerEpicAccount, "deviceId" | "secret" | "notes">,
): boolean {
  if (a.deviceId && a.secret) return true;
  if (!a.notes) return false;
  try {
    const meta = JSON.parse(a.notes);
    return Boolean(meta?.deviceId && meta?.secret);
  } catch {
    return false;
  }
}

/**
 * A copy of the account that is safe to send to a browser or return from an
 * API: no device id, secret, launcher auth or `notes` (which holds them in
 * the hosted database). Only `hasCredentials` is exposed.
 */
export function redactSellerAccount<T extends Partial<SellerEpicAccount>>(
  a: T,
): Omit<T, "deviceId" | "secret" | "launcherAuth" | "notes"> & {
  hasCredentials: boolean;
  notes: null;
} {
  const {
    deviceId: _deviceId,
    secret: _secret,
    launcherAuth: _launcherAuth,
    notes: _notes,
    ...safe
  } = a;
  void _deviceId, _secret, _launcherAuth, _notes;
  return {
    ...safe,
    notes: null,
    hasCredentials: hasEpicCredentials({
      deviceId: a.deviceId,
      secret: a.secret,
      notes: a.notes ?? null,
    }),
  };
}

/**
 * The same State with every seller account redacted. Never mutates the input
 * (the repository hands out a shared cached object).
 */
export function redactStateForClient<
  S extends { sellerAccounts: Array<Partial<SellerEpicAccount>> },
>(state: S): S {
  return {
    ...state,
    sellerAccounts: state.sellerAccounts.map((a) => redactSellerAccount(a)),
  };
}

const CREDENTIAL_KEYS = ["deviceId", "secret", "launcherAuth", "notes"];
/** Removes credential-bearing keys from an audit-log snapshot. */
export function scrubCredentialJson(value: unknown): unknown {
  if (!value || typeof value !== "object" || Array.isArray(value))
    return value;
  const copy = { ...(value as Record<string, unknown>) };
  let changed = false;
  for (const key of CREDENTIAL_KEYS)
    if (key in copy) {
      delete copy[key];
      changed = true;
    }
  return changed ? copy : value;
}
