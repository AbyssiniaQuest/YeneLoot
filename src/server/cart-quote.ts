import type { State } from "@/lib/types";
import { resolveProduct } from "@/lib/orders";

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
export function publicQuoteItem(s: State, line: QuoteLine) {
  try {
    const p = resolveProduct(s, line.type, line.productId);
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
