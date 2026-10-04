import type { State } from "./types";
import { isLiveSellerAccount } from "./epic-accounts";

/** A gifting account's numbers older than this are re-read from Epic. */
export const BOT_SYNC_STALE_MS = 60 * 60_000;

/**
 * The gifting accounts that are due for a background sync: live, enabled and
 * ACTIVE, with credentials to sync with, whose last gift-history sync is
 * missing or older than `staleMs`. Oldest first.
 */
export function staleBotIds(
  state: Pick<State, "sellerAccounts">,
  nowMs: number,
  staleMs = BOT_SYNC_STALE_MS,
): string[] {
  const age = (iso?: string | null) => {
    const t = Date.parse(iso ?? "");
    return Number.isFinite(t) ? nowMs - t : Infinity;
  };
  return (state.sellerAccounts ?? [])
    .filter(
      (a) =>
        isLiveSellerAccount(a) &&
        a.isEnabled &&
        a.status === "ACTIVE" &&
        Boolean(a.epicAccountId || a.accountReference),
    )
    .map((a) => ({ id: a.id, age: age(a.giftingSyncedAt) }))
    .filter((a) => a.age >= staleMs)
    .sort((a, b) => b.age - a.age)
    .map((a) => a.id);
}
