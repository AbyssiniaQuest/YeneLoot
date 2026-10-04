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
