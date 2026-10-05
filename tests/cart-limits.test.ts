import { describe, expect, it } from "vitest";
import { cartLinesSchema } from "@/lib/cart-workflow";
import { MAX_CART_LINES } from "@/lib/cart-limits";

const lines = (n: number) =>
  Array.from({ length: n }, (_, i) => ({ type: "GAME" as const, productId: `game-${i}` }));

describe("cart size limit", () => {
  it("allows at most 8 products in one request", () => {
    expect(MAX_CART_LINES).toBe(8);
    expect(cartLinesSchema.safeParse(lines(8)).success).toBe(true);
    expect(cartLinesSchema.safeParse(lines(9)).success).toBe(false);
    expect(cartLinesSchema.safeParse([]).success).toBe(false);
  });
});
