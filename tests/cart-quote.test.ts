import { describe, expect, it } from "vitest";
import { publicQuoteItem } from "../src/server/cart-quote";
import { createSeed } from "../src/lib/seed";

describe("public cart quote", () => {
  const state = createSeed();
  const game = state.games.find(
    (g) => state.platforms.some((p) => p.id === g.platformId && p.isEnabled),
  )!;

  it("returns only what the cart page shows, never internal fulfilment or pricing data", () => {
    const item = publicQuoteItem(state, { type: "GAME", productId: game.id });
    expect(Object.keys(item).sort()).toEqual(
      ["available", "id", "image", "mode", "title", "total", "type"].sort(),
    );
    expect(item).toMatchObject({
      id: game.id,
      type: "GAME",
      title: game.title,
      available: true,
    });
    expect(typeof item.total).toBe("number");
    for (const secret of ["instructions", "ruleId", "sourceUsd", "sourceVbucks", "externalId", "platformId", "requirements"])
      expect(item).not.toHaveProperty(secret);
  });

  it("covers every field the cart component reads", () => {
    const item = publicQuoteItem(state, { type: "GAME", productId: game.id });
    // src/components/cart.tsx reads id, type, title, total, mode, available (+ image in its type).
    for (const field of ["id", "type", "title", "total", "mode", "available", "image"])
      expect(item).toHaveProperty(field);
  });

  it("answers an unknown or unavailable product with just an unavailable marker", () => {
    expect(publicQuoteItem(state, { type: "GAME", productId: "nope" })).toEqual({
      id: "nope",
      type: "GAME",
      available: false,
    });
    const closed = { ...state, settings: { ...state.settings, maintenanceMode: true } };
    expect(publicQuoteItem(closed, { type: "GAME", productId: game.id }).available).toBe(false);
  });
});

describe("Item Shop lines in the cart", () => {
  const base = createSeed();
  const item = base.shopItems.find((i) => i.isGiftable !== false)!;
  const now = new Date("2026-10-05T12:00:00Z");
  const withOut = (outDate: string | null, extra: Record<string, unknown> = {}) => ({
    ...base,
    shopItems: base.shopItems.map((i) => (i.id === item.id ? { ...i, outDate, ...extra } : i)),
  });
  const quote = (state: typeof base) =>
    publicQuoteItem(state, { type: "FORTNITE_GIFT", productId: item.id }, now);

  it("warns on the last day: the item leaves within 24 hours", () => {
    const q = quote(withOut("2026-10-06T00:00:00Z"));
    expect(q.available).toBe(true);
    expect(q).toMatchObject({ leavingToday: true });
  });

  it("does not warn when the item stays for days or has no leave date", () => {
    expect(quote(withOut("2026-10-08T00:00:00Z"))).toMatchObject({ available: true, leavingToday: false });
    expect(quote(withOut(null))).toMatchObject({ available: true, leavingToday: false });
  });

  it("marks an item that has left the shop as unavailable so the cart drops it", () => {
    expect(quote(withOut("2026-10-05T11:00:00Z"))).toEqual({
      id: item.id,
      type: "FORTNITE_GIFT",
      available: false,
    });
    expect(quote({ ...base, shopItems: base.shopItems.filter((i) => i.id !== item.id) }).available).toBe(false);
    expect(quote(withOut(null, { isGiftable: false })).available).toBe(false);
  });

  it("never adds the warning field to games", () => {
    const game = base.games.find((g) => base.platforms.some((p) => p.id === g.platformId && p.isEnabled))!;
    expect(publicQuoteItem(base, { type: "GAME", productId: game.id })).not.toHaveProperty("leavingToday");
  });
});
