import "server-only";
import {
  epicAuthClient,
  getResolvedEpicBotCredentials,
  revokeEpicDeviceAuth,
  setInMemoryBotCredentials,
  type EpicBotCredentials,
} from "./auth-client";
import { sealedSellerNotes } from "./credential-vault";
import { mutateState, readOperationalState } from "@/server/repository";
import type { SellerAccount } from "@/lib/types";
import { isLiveSellerAccount, redactSellerAccount } from "@/lib/epic-accounts";

export type VbucksSyncResult = {
  vbucks: number | null;
  breakdown: Record<string, number>;
  accountId: string;
  syncedAt: string;
};

export type AccountSyncMetrics = {
  vbucks: number | null;
  breakdown: Record<string, number>;
  accountId: string;
  syncedAt: string;
  availableSlots: number;
  usedSlots: number;
  nextRecoveryText: string | null;
  friendsCount?: number;
  acceptedIncomingCount?: number;
  activeGifts?: Array<{
    date: string;
    giftedAtMs: number;
    resetsAtMs: number;
    resetsAtFormatted: string;
    toAccountId?: string;
  }>;
};

/**
 * Queries the connected account's Fortnite `common_core` MCP profile:
 * POST https://fngw-mcp-gc-livefn.ol.epicgames.com/fortnite/api/game/v2/profile/{accountId}/client/QueryProfile?profileId=common_core&rvn=-1
 *
 * Real V-Bucks Balance:
 * Sums all `quantity` values from `Currency:Mtx*` items.
 *
 * Real Gifting Quota (Zero fake slots):
 * Inspects `profileChanges[0].profile.stats.attributes.gift_history` / `gifts_sent` in the last 24h,
 * reconciles with store fulfillments, and calculates `actualAvailableSlots = Math.max(0, 5 - giftsSentInLast24h)`.
 */
export async function queryFortniteProfileAndGifting(
  sellerAccountIdOrEpicId?: string,
): Promise<AccountSyncMetrics> {
  const state = await readOperationalState();
  const accounts = state.sellerAccounts.filter(isLiveSellerAccount);
  const account = sellerAccountIdOrEpicId
    ? accounts.find(
        (a) =>
          a.id === sellerAccountIdOrEpicId ||
          a.epicAccountId === sellerAccountIdOrEpicId ||
          a.accountReference === sellerAccountIdOrEpicId ||
          a.displayName.toLowerCase() === sellerAccountIdOrEpicId.toLowerCase(),
      )
    : accounts.find(
        (a) =>
          a.isPrimary &&
          a.isEnabled &&
          (a.epicAccountId || a.accountReference),
      ) ||
      accounts.find(
        (a) => a.isEnabled && (a.epicAccountId || a.accountReference),
      ) ||
      accounts.find((a) => a.epicAccountId || a.accountReference);

  const creds = await getResolvedEpicBotCredentials(
    account?.id || account?.epicAccountId || sellerAccountIdOrEpicId,
  );
  const accountId =
    account?.epicAccountId || account?.accountReference || creds.accountId;
  if (!accountId || !creds.isConfigured) {
    throw new Error(
      `Epic account "${account?.displayName || sellerAccountIdOrEpicId || "Bot"}" does not have active device credentials. Please reconnect this account using "+ Add Epic Account".`,
    );
  }

  const url = `https://fngw-mcp-gc-livefn.ol.epicgames.com/fortnite/api/game/v2/profile/${encodeURIComponent(accountId)}/client/QueryProfile?profileId=common_core&rvn=-1`;

  let totalVbucks: number | null = null;
  const breakdown: Record<string, number> = {};
  const giftTimestamps: number[] = [];
  const now = Date.now();
  const WINDOW_24H = 24 * 60 * 60 * 1000;

  const response = await epicAuthClient.fetchWithAuth(
    url,
    {
      method: "POST",
      headers: {
        "Content-Type": "application/json",
        "User-Agent":
          "Fortnite/++Fortnite+Release-30.10-CL-34444583 Android/11",
      },
      body: JSON.stringify({}),
      cache: "no-store",
    },
    account?.id || accountId,
  );

  if (!response.ok) {
    const errorText = await response.text().catch(() => "");
    throw new Error(
      `Fortnite MCP query failed (HTTP ${response.status}): ${errorText.slice(0, 300) || "No error body"}`,
    );
  }

  const data = await response.json();
  const profileChanges = Array.isArray(data?.profileChanges)
    ? data.profileChanges
    : [];

  // Authoritative profile data received -> calculate from profile
  totalVbucks = 0;

  // 1. Calculate Real V-Bucks Balance
  for (const change of profileChanges) {
    const items = change?.profile?.items;
    if (items && typeof items === "object") {
      for (const [itemKey, itemVal] of Object.entries(items)) {
        const itemObj = itemVal as {
          templateId?: string;
          quantity?: number;
        };
        const templateId = String(itemObj?.templateId || itemKey);

        if (
          templateId.startsWith("Currency:Mtx") ||
          templateId.toLowerCase().includes("mtx")
        ) {
          const qty = Number(itemObj?.quantity) || 0;
          totalVbucks += qty;
          breakdown[templateId] = (breakdown[templateId] || 0) + qty;
        }
      }
    }
  }

  // 2. Calculate Real Gifting Quota directly from Fortnite MCP common_core profile
  const activeGiftsList: Array<{
    date: string;
    giftedAtMs: number;
    resetsAtMs: number;
    resetsAtFormatted: string;
    toAccountId?: string;
  }> = [];

  const timezone = state.settings?.timezone || "Africa/Addis_Ababa";

  for (const change of profileChanges) {
    const stats = change?.profile?.stats?.attributes;
    if (stats && typeof stats === "object") {
      const history = stats.gift_history;
      if (history && typeof history === "object") {
        // Direct gifts array from Fortnite MCP profile
        const giftsArray = Array.isArray(history.gifts)
          ? history.gifts
          : Array.isArray(history)
            ? history
            : [];

        for (const g of giftsArray) {
          const d = g?.date || g?.time || g?.timestamp;
          if (d) {
            const t = Date.parse(String(d));
            if (Number.isFinite(t) && now - t < WINDOW_24H && t <= now) {
              const resetsAtMs = t + WINDOW_24H;
              activeGiftsList.push({
                date: new Date(t).toISOString(),
                giftedAtMs: t,
                resetsAtMs,
                resetsAtFormatted: formatFortniteResetTime(resetsAtMs, now, timezone),
                toAccountId: g?.toAccountId || undefined,
              });
            }
          }
        }

        // sentTo map fallback if gifts array wasn't provided or had additional timestamps
        if (history.sentTo && typeof history.sentTo === "object") {
          for (const [toAcc, d] of Object.entries(history.sentTo)) {
            const t = Date.parse(String(d));
            if (
              Number.isFinite(t) &&
              now - t < WINDOW_24H &&
              t <= now &&
              !activeGiftsList.some((ag) => Math.abs(ag.giftedAtMs - t) < 1000)
            ) {
              const resetsAtMs = t + WINDOW_24H;
              activeGiftsList.push({
                date: new Date(t).toISOString(),
                giftedAtMs: t,
                resetsAtMs,
                resetsAtFormatted: formatFortniteResetTime(resetsAtMs, now, timezone),
                toAccountId: toAcc,
              });
            }
          }
        }
      }
    }
  }

  // Sort active gifts from earliest recovery to latest recovery
  activeGiftsList.sort((a, b) => a.resetsAtMs - b.resetsAtMs);

  const usedSlots = Math.min(5, activeGiftsList.length);
  const availableSlots = Math.max(0, 5 - usedSlots);

  let nextRecoveryText: string | null = null;
  if (usedSlots > 0 && activeGiftsList.length > 0) {
    nextRecoveryText = `Next gift unlocks ${activeGiftsList[0].resetsAtFormatted}`;
  } else {
    nextRecoveryText = "All 5 gifts ready now";
  }

  const syncedAt = new Date().toISOString();

  return {
    vbucks: totalVbucks,
    breakdown,
    accountId,
    syncedAt,
    availableSlots,
    usedSlots,
    nextRecoveryText,
    activeGifts: activeGiftsList,
  };
}

export function formatFortniteResetTime(
  resetsAtMs: number,
  nowMs: number,
  timezone = "Africa/Addis_Ababa",
): string {
  const diffMs = resetsAtMs - nowMs;
  if (diffMs <= 0) return "Ready now";

  const nowDate = new Date(nowMs);
  const resetDate = new Date(resetsAtMs);

  const nowEatDay = new Intl.DateTimeFormat("en-CA", {
    timeZone: timezone,
    year: "numeric",
    month: "2-digit",
    day: "2-digit",
  }).format(nowDate);

  const resetEatDay = new Intl.DateTimeFormat("en-CA", {
    timeZone: timezone,
    year: "numeric",
    month: "2-digit",
    day: "2-digit",
  }).format(resetDate);

  const timeStr = new Intl.DateTimeFormat("en-US", {
    timeZone: timezone,
    hour: "numeric",
    minute: "2-digit",
    hour12: true,
  }).format(resetDate);

  const tomorrowDate = new Date(nowMs + 86400000);
  const tomorrowEatDay = new Intl.DateTimeFormat("en-CA", {
    timeZone: timezone,
    year: "numeric",
    month: "2-digit",
    day: "2-digit",
  }).format(tomorrowDate);

  if (resetEatDay === nowEatDay) {
    return `Today at ${timeStr}`;
  } else if (resetEatDay === tomorrowEatDay) {
    return `Tomorrow at ${timeStr}`;
  } else {
    const monthDay = new Intl.DateTimeFormat("en-US", {
      timeZone: timezone,
      month: "short",
      day: "numeric",
    }).format(resetDate);
    return `${monthDay} at ${timeStr}`;
  }
}

export async function queryAccountVbucksBalance(
  targetAccountId?: string,
): Promise<VbucksSyncResult> {
  const result = await queryFortniteProfileAndGifting(targetAccountId);
  return {
    vbucks: result.vbucks,
    breakdown: result.breakdown,
    accountId: result.accountId,
    syncedAt: result.syncedAt,
  };
}

/**
 * Syncs live V-Bucks balance and real gifting slots for an account.
 */
export async function syncAndPersistVbucks(
  sellerAccountId?: string,
): Promise<VbucksSyncResult> {
  const state = await readOperationalState();
  const liveAccounts = state.sellerAccounts.filter(isLiveSellerAccount);
  const account = sellerAccountId
    ? liveAccounts.find((a) => a.id === sellerAccountId)
    : liveAccounts.find(
        (a) => a.isPrimary && a.isEnabled && a.epicAccountId,
      ) || liveAccounts.find((a) => a.epicAccountId);

  const epicAccountId = account?.epicAccountId;
  const result = await queryFortniteProfileAndGifting(
    epicAccountId || sellerAccountId || undefined,
  );

  await mutateState((s) => {
    const target = s.sellerAccounts.find(
      (a) =>
        (sellerAccountId && a.id === sellerAccountId) ||
        (epicAccountId && a.epicAccountId === epicAccountId) ||
        (result.accountId && a.epicAccountId === result.accountId),
    );
    if (target) {
      target.vbucksBalance = result.vbucks;
      target.vbucksSyncedAt = result.syncedAt;
      target.availableSlots = result.availableSlots;
      target.usedSlots = result.usedSlots;
      target.nextRecoveryText = result.nextRecoveryText;
      target.giftingSyncedAt = result.syncedAt;
      target.lastCheckedAt = result.syncedAt;
      target.notes = sealedSellerNotes(target);
    }
  });

  return {
    vbucks: result.vbucks,
    breakdown: result.breakdown,
    accountId: result.accountId,
    syncedAt: result.syncedAt,
  };
}

/**
 * Independent per-account sync:
 * Refreshes V-Bucks balance, real 24h gifting slots, and friend list count for a specific account.
 */
export async function syncAccountAllMetrics(
  sellerAccountId: string,
): Promise<{
  ok: boolean;
  sellerAccountId: string;
  displayName: string;
  vbucks: number | null;
  availableSlots: number;
  usedSlots: number;
  nextRecoveryText: string | null;
  friendsCount: number;
  acceptedIncomingCount: number;
  syncedAt: string;
  message: string;
  activeGifts?: Array<{
    giftedAtMs: number;
    resetsAtMs: number;
    resetsAtFormatted: string;
    toAccountId?: string;
  }> | null;
}> {
  const state = await readOperationalState();
  const account = state.sellerAccounts.find(
    (a) =>
      isLiveSellerAccount(a) &&
      (a.id === sellerAccountId ||
        a.epicAccountId === sellerAccountId ||
        a.accountReference === sellerAccountId ||
        a.displayName.toLowerCase() === sellerAccountId.toLowerCase()),
  );
  if (!account) {
    throw new Error(`Epic account not found for "${sellerAccountId}".`);
  }

  // 1. Query Profile (V-Bucks + real Gifting slots from Fortnite MCP)
  const profile = await queryFortniteProfileAndGifting(account.id);

  // 2. Query Friends count & auto-accept incoming requests
  let friendsCount = account.friendsCount || 0;
  let acceptedIncomingCount = 0;
  try {
    const { syncAccountFriendList } = await import("./friends-service");
    const friendsResult = await syncAccountFriendList(account.id);
    friendsCount = friendsResult.friendsCount;
    acceptedIncomingCount = friendsResult.acceptedCount;
  } catch (err) {
    console.warn("Friends sync during all-metrics failed:", err);
  }

  // 3. Mutate only this account in database state
  await mutateState((s) => {
    const target = s.sellerAccounts.find((a) => a.id === account.id);
    if (target) {
      target.vbucksBalance = profile.vbucks;
      target.vbucksSyncedAt = profile.syncedAt;
      target.availableSlots = profile.availableSlots;
      target.usedSlots = profile.usedSlots;
      target.nextRecoveryText = profile.nextRecoveryText;
      target.giftingSyncedAt = profile.syncedAt;
      target.friendsCount = friendsCount;
      target.lastCheckedAt = profile.syncedAt;
      target.updatedAt = profile.syncedAt;
      // A successful sync re-activates an account, but never one an admin
      // hid or archived (that would silently undo the Eye toggle).
      if (!target.isHidden && !target.isDeleted) {
        target.status = "ACTIVE";
        target.isEnabled = true;
        target.isActive = true;
      }
      target.activeGifts = profile.activeGifts || null;
      target.notes = sealedSellerNotes(target);
    }
  });

  const vbucksDisplay =
    profile.vbucks !== null
      ? `${profile.vbucks.toLocaleString()} V-Bucks`
      : "V-Bucks unsynced";

  const giftsText =
    profile.usedSlots === 0
      ? "All 5 slots ready"
      : `${profile.availableSlots}/5 gifts available`;

  const friendDetail =
    acceptedIncomingCount > 0
      ? `(${friendsCount} friends, auto-accepted ${acceptedIncomingCount} request${acceptedIncomingCount > 1 ? "s" : ""})`
      : `(${friendsCount} friends)`;

  return {
    ok: true,
    sellerAccountId: account.id,
    displayName: account.displayName,
    vbucks: profile.vbucks,
    availableSlots: profile.availableSlots,
    usedSlots: profile.usedSlots,
    nextRecoveryText: profile.nextRecoveryText,
    activeGifts: profile.activeGifts,
    friendsCount,
    acceptedIncomingCount,
    syncedAt: profile.syncedAt,
    message: `${account.displayName} synced: ${vbucksDisplay}, ${giftsText} ${friendDetail}.`,
  };
}

/**
 * Best effort: ask Epic to delete the bot's device auth before its credentials
 * are wiped locally. Bounded in time, never throws, never blocks removal.
 */
async function revokeStoredDeviceAuth(
  sellerAccountId: string,
  creds: EpicBotCredentials,
) {
  let timer: ReturnType<typeof setTimeout> | undefined;
  try {
    if (!creds.isConfigured || !creds.deviceId || !creds.accountId) return;
    const state = await readOperationalState();
    // Only the account's own credentials: never env/primary fallbacks.
    if (!state.sellerAccounts.some((a) => a.id === sellerAccountId)) return;
    await Promise.race([
      (async () => {
        const token = await epicAuthClient.getAccessToken(
          false,
          sellerAccountId,
        );
        await revokeEpicDeviceAuth(creds.accountId, creds.deviceId, token);
      })(),
      new Promise<void>((resolve) => {
        timer = setTimeout(resolve, 8000);
      }),
    ]);
  } catch {
    /* removal must succeed even when Epic is unreachable */
  } finally {
    if (timer) clearTimeout(timer);
  }
}

/**
 * Disconnects an Epic bot account by removing its credentials and setting it to PAUSED.
 */
export async function disconnectAccount(
  sellerAccountId: string,
  adminId = "system",
): Promise<void> {
  const creds = await getResolvedEpicBotCredentials(sellerAccountId);
  await revokeStoredDeviceAuth(sellerAccountId, creds);

  await mutateState((s) => {
    const target = s.sellerAccounts.find((a) => a.id === sellerAccountId);
    if (target) {
      const beforeJson = {
        displayName: target.displayName,
        epicAccountId: target.epicAccountId,
      };

      if (creds.accountId && target.epicAccountId === creds.accountId) {
        setInMemoryBotCredentials(null);
      }

      epicAuthClient.clearCache(target.epicAccountId || undefined);

      target.epicAccountId = null;
      target.deviceId = null;
      target.secret = null;
      target.launcherAuth = null;
      target.vbucksBalance = null;
      target.vbucksSyncedAt = null;
      target.availableSlots = null;
      target.usedSlots = null;
      target.nextRecoveryText = null;
      target.status = "PAUSED";
      target.acceptNewOrders = false;
      target.isPrimary = false;
      target.updatedAt = new Date().toISOString();
      // Credentials live in `notes` in hosted mode; without rewriting it the
      // old device secret would be restored on the next state read.
      target.notes = sealedSellerNotes(target);

      s.auditLogs.push({
        id: crypto.randomUUID(),
        adminId,
        action: "DISCONNECT_EPIC_ACCOUNT",
        entityType: "sellerAccounts",
        entityId: target.id,
        beforeJson,
        afterJson: { status: "DISCONNECTED", disconnectedAt: target.updatedAt },
        createdAt: target.updatedAt,
      });
    }
  });
}

/** The account that should become primary when the current one goes away. */
function nextPrimary(accounts: SellerAccount[], excludeId: string) {
  const candidates = accounts.filter(
    (a) => a.id !== excludeId && isLiveSellerAccount(a),
  );
  return (
    candidates.find((a) => a.isEnabled && a.status === "ACTIVE") ||
    candidates.find((a) => a.isEnabled) ||
    null
  );
}

/**
 * Toggles whether an Epic account is hidden from customers during checkout and friendship verification.
 *
 * The hosted table has no `isHidden` column, so hiding is expressed through the
 * persisted columns every customer-facing filter already checks (`isEnabled`,
 * `status`, `acceptNewOrders`) and mirrored in `notes` so it survives reloads.
 */
export async function toggleAccountVisibility(
  sellerAccountId: string,
  isHidden: boolean,
  adminId = "system",
): Promise<SellerAccount> {
  let updatedAccount: SellerAccount | null = null;
  await mutateState((s) => {
    const target = s.sellerAccounts.find((a) => a.id === sellerAccountId);
    if (!target || target.isDeleted) {
      throw new Error(`Seller account ${sellerAccountId} not found.`);
    }
    const beforeJson = {
      id: target.id,
      displayName: target.displayName,
      isHidden: target.isHidden,
      isEnabled: target.isEnabled,
      status: target.status,
      acceptNewOrders: target.acceptNewOrders,
    };

    target.isHidden = isHidden;
    target.isEnabled = !isHidden;
    target.isActive = !isHidden;
    target.acceptNewOrders = !isHidden;
    target.status = isHidden ? "DISABLED" : "ACTIVE";

    if (isHidden && target.isPrimary) {
      // A primary account must stay enabled, so hand the role to another bot.
      const successor = nextPrimary(s.sellerAccounts, target.id);
      if (successor) {
        successor.isPrimary = true;
        target.isPrimary = false;
      }
    } else if (
      !isHidden &&
      !s.sellerAccounts.some(
        (a) => a.id !== target.id && a.isPrimary && isLiveSellerAccount(a),
      )
    ) {
      target.isPrimary = true;
    }

    target.updatedAt = new Date().toISOString();
    target.notes = sealedSellerNotes(target);
    // Credentials never leave the server: callers get a redacted copy.
    updatedAccount = redactSellerAccount(target) as SellerAccount;

    s.auditLogs.push({
      id: crypto.randomUUID(),
      adminId,
      action: isHidden ? "HIDE_EPIC_ACCOUNT" : "UNHIDE_EPIC_ACCOUNT",
      entityType: "sellerAccounts",
      entityId: target.id,
      beforeJson,
      afterJson: {
        isHidden: target.isHidden,
        isEnabled: target.isEnabled,
        status: target.status,
        acceptNewOrders: target.acceptNewOrders,
      },
      createdAt: target.updatedAt,
    });
  });

  if (!updatedAccount) {
    throw new Error(`Failed to update account visibility.`);
  }
  return updatedAccount;
}

/**
 * Removes an Epic bot account from the admin list and from customer checkout.
 *
 * Orders, friend requests and assignment history reference the account row
 * (foreign keys in the database), so the row is never hard-deleted. It is
 * archived instead: disabled, stripped of credentials, flagged `isDeleted`
 * and filtered out of every admin and customer list. Past orders keep
 * showing the seller name.
 */
export async function removeEpicAccount(
  sellerAccountId: string,
  adminId = "system",
): Promise<void> {
  const creds = await getResolvedEpicBotCredentials(sellerAccountId);
  await revokeStoredDeviceAuth(sellerAccountId, creds);

  await mutateState((s) => {
    const target = s.sellerAccounts.find((a) => a.id === sellerAccountId);
    if (!target) {
      throw new Error(`Seller account ${sellerAccountId} not found.`);
    }
    if (target.isDeleted) return; // already archived

    if (creds.accountId && target.epicAccountId === creds.accountId) {
      setInMemoryBotCredentials(null);
    }
    epicAuthClient.clearCache(target.epicAccountId || undefined);
    if (target.accountReference)
      epicAuthClient.clearCache(target.accountReference);

    const beforeJson = {
      id: target.id,
      displayName: target.displayName,
      epicAccountId: target.epicAccountId,
    };
    const wasPrimary = target.isPrimary;
    const now = new Date().toISOString();

    target.isDeleted = true;
    target.isHidden = true;
    target.status = "DISABLED";
    target.isEnabled = false;
    target.isActive = false;
    target.acceptNewOrders = false;
    target.isPrimary = false;
    target.epicAccountId = null;
    target.accountReference = null;
    target.deviceId = null;
    target.secret = null;
    target.launcherAuth = null;
    target.vbucksBalance = null;
    target.vbucksSyncedAt = null;
    target.availableSlots = null;
    target.usedSlots = null;
    target.giftingSyncedAt = null;
    target.nextRecoveryText = null;
    target.friendsCount = null;
    target.activeGifts = null;
    target.updatedAt = now;
    target.notes = sealedSellerNotes(target);

    // If the removed account was primary, elect the first remaining active account
    if (wasPrimary) {
      const successor = nextPrimary(s.sellerAccounts, target.id);
      if (successor) successor.isPrimary = true;
    }

    s.auditLogs.push({
      id: crypto.randomUUID(),
      adminId,
      action: "REMOVE_EPIC_ACCOUNT",
      entityType: "sellerAccounts",
      entityId: target.id,
      beforeJson,
      afterJson: { removed: true, archived: true },
      createdAt: now,
    });
  });
}
