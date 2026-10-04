import "server-only";
import {
  checkCustomerFriendship,
  type FriendshipCheckResult,
} from "@/server/epic/friends-service";
import type { GiftFriendFact } from "@/lib/gift-schedule";

/**
 * Reduces a live friendship check to the one thing delivery planning needs per
 * bot: how many more hours until Epic lets that bot gift this customer.
 * Returns null when Epic could not be asked about any bot.
 */
export function giftFactsFromCheck(
  result: FriendshipCheckResult,
): GiftFriendFact[] | null {
  if (!result.bots?.length) return null;
  const required = result.requiredHours;
  return result.bots.map((b) => ({
    botId: b.botId,
    hoursUntilEligible:
      b.status === "ELIGIBLE"
        ? 0
        : b.status === "WAITING_PERIOD"
          ? (b.hoursRemaining ?? required)
          : b.status === "PENDING_REQUEST" || b.status === "NOT_FRIENDS"
            ? required
            : null,
  }));
}

/**
 * Asks Epic right now how the customer stands with our gifting accounts. Any
 * failure is reported as "unknown" (null), never as "not friends", so an Epic
 * outage can delay a promise but never wrongly refuse an order.
 */
export async function liveGiftFacts(
  epicUsername: string,
  options: { includeBotId?: string | null } = {},
): Promise<GiftFriendFact[] | null> {
  const name = epicUsername.trim();
  if (name.length < 2) return null;
  try {
    return giftFactsFromCheck(await checkCustomerFriendship(name, options));
  } catch {
    return null;
  }
}
