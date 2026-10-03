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

/** The JSON stored in `notes` for an account, including hidden/deleted flags. */
export function sellerNotes(
  a: Partial<SellerEpicAccount>,
  extra: Record<string, unknown> = {},
) {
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
