import "server-only";
import { readOperationalState } from "@/server/repository";
import {
  epicAuthClient,
  getEpicBotCredentials,
  getResolvedEpicBotCredentials,
} from "./auth-client";

export type GiftingQuotaStatus = {
  giftingAvailable: boolean;
  remainingSlots: number;
  maxSlots: number;
  sentIn24h: number;
  nextAvailableSlotInHours: number | null;
  message: string | null;
};

const MAX_DAILY_GIFTS = 5;
const ROLLING_WINDOW_MS = 24 * 60 * 60 * 1000;

/**
 * Checks Fortnite daily gift allowance (5/5 quota) using dual-track monitoring:
 * 1. Database tracker: counts orders created or completed within the past 24 hours.
 * 2. Optional Fortnite MCP API QueryProfile on common_core if bot client is connected.
 */
export async function getDailyGiftingQuota(
  sellerAccountId?: string,
): Promise<GiftingQuotaStatus> {
  const now = Date.now();
  const state = await readOperationalState();

  // 1. Database Track: Count active/completed gift orders in the rolling 24h window
  const recentGiftOrders = state.orders
    .filter((order) => {
      if (order.orderType !== "FORTNITE_GIFT") return false;
      if (["CANCELLED", "FAILED", "REFUNDED"].includes(order.status)) return false;
      if (sellerAccountId && order.sellerAccountId && order.sellerAccountId !== sellerAccountId) {
        return false;
      }
      const orderTime = Date.parse(order.createdAt);
      return Number.isFinite(orderTime) && now - orderTime < ROLLING_WINDOW_MS;
    })
    .sort((a, b) => Date.parse(a.createdAt) - Date.parse(b.createdAt));

  const dbSentCount = recentGiftOrders.length;
  let mcpSentCount: number | null = null;

  // 2. Fortnite MCP common_core Profile Check (if live bot is configured)
  const creds = sellerAccountId
    ? await getResolvedEpicBotCredentials(sellerAccountId)
    : getEpicBotCredentials(state);

  if (creds.isConfigured && creds.accountId) {
    try {
      const url = `https://fngw-mcp-gc-livefn.ol.epicgames.com/fortnite/api/game/v2/profile/${encodeURIComponent(creds.accountId)}/client/QueryProfile?profileId=common_core&rvn=-1`;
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
        },
        sellerAccountId || creds.accountId,
      );

      if (response.ok) {
        const data = await response.json();
        const profile = data?.profileChanges?.[0]?.profile;
        const stats = profile?.stats?.attributes;
        if (typeof stats?.daily_gift_count === "number") {
          mcpSentCount = stats.daily_gift_count;
        }
      }
    } catch {
      // Gracefully fall back to database tracker if Fortnite API is unreachable
    }
  }

  // Use maximum count for maximum safety
  const effectiveCount = Math.max(
    dbSentCount,
    mcpSentCount !== null ? mcpSentCount : 0,
  );
  const remainingSlots = Math.max(0, MAX_DAILY_GIFTS - effectiveCount);
  const giftingAvailable = remainingSlots > 0;

  let nextAvailableSlotInHours: number | null = null;
  if (!giftingAvailable) {
    if (recentGiftOrders.length > 0) {
      const oldestTime = Date.parse(recentGiftOrders[0].createdAt);
      const expiryTime = oldestTime + ROLLING_WINDOW_MS;
      nextAvailableSlotInHours = Math.max(
        1,
        Math.ceil((expiryTime - now) / (1000 * 60 * 60)),
      );
    } else {
      // Default to next 00:00 UTC if no recent order timestamp
      const tomorrowUtc = new Date();
      tomorrowUtc.setUTCHours(24, 0, 0, 0);
      nextAvailableSlotInHours = Math.max(
        1,
        Math.ceil((tomorrowUtc.getTime() - now) / (1000 * 60 * 60)),
      );
    }
  }

  const message = !giftingAvailable
    ? `Today's instant gifting slots are full. You can place your order now, and delivery will queue automatically once the daily reset clears in approximately ${nextAvailableSlotInHours} hour(s).`
    : null;

  return {
    giftingAvailable,
    remainingSlots,
    maxSlots: MAX_DAILY_GIFTS,
    sentIn24h: effectiveCount,
    nextAvailableSlotInHours,
    message,
  };
}
