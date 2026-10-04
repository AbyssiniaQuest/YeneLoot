import { describe, expect, it } from "vitest";
import { createSeed } from "../src/lib/seed";
import { upgradeWorkflowState } from "../src/lib/workflow-defaults";
import { resolveProduct } from "../src/lib/orders";
import { calculateGameEtbPrice } from "../src/lib/pricing";

const totals = (rate: number) => {
  const s = upgradeWorkflowState(createSeed());
  s.settings.usdToEtbRate = rate;
  const game = s.games.find((g) => g.manualEtbPrice === null)!;
  return {
    s,
    game: resolveProduct(s, "GAME", game.id).total,
    item: resolveProduct(s, "FORTNITE_GIFT", s.shopItems[0].id).total,
    pack: resolveProduct(s, "VBUCKS_SERVICE", s.packages[0].id).total,
  };
};

describe("changing the USD→ETB exchange rate", () => {
  it("reprices games but never Item Shop gifts or V-Bucks packages", () => {
    const before = totals(190),
      after = totals(210);
    expect(after.game).toBeGreaterThan(before.game);
    expect(after.item).toBe(before.item);
    expect(after.pack).toBe(before.pack);
  });
  it("moves a game price in proportion to the rate", () => {
    const { s } = totals(190);
    const game = s.games.find((g) => g.manualEtbPrice === null)!;
    const price = (rate: number) =>
      calculateGameEtbPrice(game, s.pricingRules, {
        ...s.settings,
        usdToEtbRate: rate,
      });
    expect(price(200).convertedBase / price(100).convertedBase).toBeCloseTo(2);
    expect(price(200).final).toBeGreaterThan(price(100).final);
  });
  it("leaves a manually priced game at its manual price", () => {
    const { s } = totals(190);
    const game = { ...s.games[0], manualEtbPrice: 1234 };
    for (const rate of [100, 190, 400])
      expect(
        calculateGameEtbPrice(game, s.pricingRules, {
          ...s.settings,
          usdToEtbRate: rate,
        }).final,
      ).toBe(1234);
  });
});
