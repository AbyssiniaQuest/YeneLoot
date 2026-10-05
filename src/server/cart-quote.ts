import type { State } from "@/lib/types";
import { resolveProduct } from "@/lib/orders";
import { itemAvailability } from "@/lib/gift-schedule";

/** An Item Shop item that leaves within this long is on its last day. */
const LAST_DAY_MS = 24 * 60 * 60 * 1000;

export type QuoteLine = {
  type: "GAME" | "FORTNITE_GIFT" | "VBUCKS_SERVICE";
  productId: string;
};

/**
 * One cart line as the public cart page needs it. `resolveProduct` also knows
 * internal facts (fulfilment instructions, pricing rule id, supplier cost,
 * external ids); none of those may reach a visitor, so the answer is built
 * field by field instead of spreading the product.
 */
export function publicQuoteItem(
  s: State,
  line: QuoteLine,
  now: Date = new Date(),
) {
  try {
    const p = resolveProduct(s, line.type, line.productId);
    if (line.type === "FORTNITE_GIFT") {
      // Item Shop items come and go with the daily shop refresh: an item that
      // has left (or is no longer giftable) is unavailable, and one that leaves
      // within a day is flagged so the cart can warn "Leaving today".
      const availability = itemAvailability(s, line.productId, now);
      if (availability.gone)
        return {
          id: line.productId,
          type: line.type,
          available: false as const,
        };
      return {
        id: p.id,
        type: line.type,
        title: p.title,
        image: p.image,
        total: p.total,
        mode: p.mode,
        available: true as const,
        leavingToday:
          availability.leavesAtMs !== null &&
          availability.leavesAtMs - now.getTime() < LAST_DAY_MS,
      };
    }
    return {
      id: p.id,
      type: line.type,
      title: p.title,
      image: p.image,
      total: p.total,
      mode: p.mode,
      available: true as const,
    };
  } catch {
    return {
      id: line.productId,
      type: line.type,
      available: false as const,
    };
  }
}
