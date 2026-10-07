import { describe, it, expect } from "vitest";
import { createSeed, defaultRule } from "../src/lib/seed";
import { calculateGameEtbPrice, activeCashbackPercent } from "../src/lib/pricing";
import {
  buildEpicCardRule,
  epicCardValues,
  EPIC_CARD_RULE_ID,
  EPIC_STARTING_VALUES,
  previewEpicPricing,
} from "../src/lib/epic-pricing";
import { epicCardSchema, pricingRuleSchema } from "../src/lib/validation";
import type { Game, PricingRule } from "../src/lib/types";

const seed = createSeed();
const settings = { ...seed.settings, usdToEtbRate: 195 };
const game = (usd: number, sale: number | null = null): Game => ({
  ...seed.games[0],
  id: "g-" + usd,
  platformId: "epic",
  genres: [],
  publisher: "",
  originalUsdPrice: usd,
  saleUsdPrice: sale,
  discountStartsAt: null,
  discountEndsAt: null,
  manualEtbPrice: null,
  isVisible: true,
  isSupported: true,
  isBlocked: false,
  isApproved: true,
});
const card = (over: Partial<Parameters<typeof buildEpicCardRule>[1]> = {}) =>
  buildEpicCardRule(
    undefined,
    { ...epicCardValues(undefined), ...over },
    "epic",
    "admin",
    "2026-10-07T00:00:00.000Z",
  );
const price = (usd: number, rules: PricingRule[], now?: Date) =>
  calculateGameEtbPrice(game(usd), rules, settings, now);

describe("old rules are untouched when the new fields are empty", () => {
  const old = seed.pricingRules;
  it("prices the same as before and keeps the result shape", () => {
    for (const usd of [0.5, 1.31, 9.99, 10.01, 19.99, 30, 59.99, 99.99, 100.01, 149.99]) {
      const g = game(usd),
        r = calculateGameEtbPrice(g, old, settings),
        e = calculateGameEtbPrice(g, old.map((x) => ({ ...x, minimumProfitEtb: null, cashbackPercent: null })), settings);
      expect(e.final).toBe(r.final);
      expect(e.raw).toBe(r.raw);
      expect(r.cashback).toBe(0);
      expect(r.minimumProfitApplied).toBe(false);
      expect(Object.keys(r)).toEqual(
        expect.arrayContaining(["source", "exchangeRate", "convertedBase", "markup", "fixedAdjustment", "raw", "rounding", "final", "ruleId", "ruleName", "priority", "manual"]),
      );
    }
  });
  it("a card rule with margin only (no minimum, no cashback) is the plain percentage formula", () => {
    const rule = { ...card({ percentageMarkup: 20, minimumProfitEtb: 0, roundingMode: "NEAREST" }) };
    const p = price(10, [defaultRule, rule]);
    expect(p.raw).toBeCloseTo(10 * 195 * 1.2, 6);
    expect(p.final).toBe(2340);
  });
});

describe("minimum profit and cashback", () => {
  it("Watch Over Christmas: $1.31 with a 100 ETB minimum rounds up to 360", () => {
    const rule = card({ percentageMarkup: 5, minimumProfitEtb: 100 });
    const p = price(1.31, [defaultRule, rule]);
    expect(p.convertedBase).toBeCloseTo(255.45, 2);
    expect(p.minimumProfitApplied).toBe(true);
    expect(p.markup).toBe(100);
    expect(p.final).toBe(360);
  });
  it("the minimum is applied before the cashback is taken off", () => {
    const rule = card({ percentageMarkup: 5, minimumProfitEtb: 100, cashbackPercent: 5 });
    const p = price(1.31, [defaultRule, rule]);
    // 255.45 + 100 − 12.77 = 342.68 → rounds up to 350
    expect(p.cashback).toBeCloseTo(12.77, 2);
    expect(p.raw).toBeCloseTo(342.68, 2);
    expect(p.final).toBe(350);
  });
  it("a bigger percentage beats the minimum", () => {
    const rule = card({ percentageMarkup: 20, minimumProfitEtb: 100 });
    const p = price(100, [defaultRule, rule]);
    expect(p.minimumProfitApplied).toBe(false);
    expect(p.markup).toBeCloseTo(3900, 6);
  });
  it("allows a 0% margin", () => {
    expect(epicCardSchema.safeParse({ ...epicCardValues(undefined), percentageMarkup: 0, minimumProfitEtb: 0 }).success).toBe(true);
    const rule = card({ percentageMarkup: 0, minimumProfitEtb: 0, roundingMode: "NEAREST" });
    expect(pricingRuleSchema.safeParse(rule).success).toBe(true);
    expect(price(10, [defaultRule, rule]).final).toBe(1950);
  });
  it("rounding up never lowers a price and keeps the profit", () => {
    const rule = card({ percentageMarkup: 5, minimumProfitEtb: 200, roundingMode: "UP", roundingIncrement: 10 });
    for (const usd of [0.99, 1.31, 4.99, 19.99, 59.99]) {
      const p = price(usd, [defaultRule, rule]);
      expect(p.final).toBeGreaterThanOrEqual(p.raw);
      expect(p.final - p.convertedBase).toBeGreaterThanOrEqual(200);
    }
  });
  it("a dearer game never costs less (no band jumps)", () => {
    const rule = card({ percentageMarkup: 5, minimumProfitEtb: 200, cashbackPercent: 5 });
    let last = 0;
    for (let cents = 1; cents <= 30000; cents += 7) {
      const final = price(cents / 100, [defaultRule, rule]).final;
      expect(final).toBeGreaterThanOrEqual(last);
      last = final;
    }
  });
  it("free games keep the old behaviour: no profit floor or cashback", () => {
    const rule = card({ minimumProfitEtb: 200, cashbackPercent: 5 });
    const p = price(0, [defaultRule, rule]);
    expect(p.markup).toBe(0);
    expect(p.cashback).toBe(0);
    expect(p.final).toBe(10);
  });
  it("a manual price still wins", () => {
    const g = { ...game(10), manualEtbPrice: 999 };
    const p = calculateGameEtbPrice(g, [defaultRule, card()], settings);
    expect(p.final).toBe(999);
    expect(p.manual).toBe(true);
    expect(p.cashback).toBe(0);
  });
  it("applies to sale prices", () => {
    const g = game(60, 1.31),
      p = calculateGameEtbPrice(g, [defaultRule, card({ percentageMarkup: 5, minimumProfitEtb: 100 })], settings);
    expect(p.source).toBe(1.31);
    expect(p.final).toBe(360);
  });
  it("only works with the percentage method", () => {
    const rule = { ...card(), pricingMethod: "FIXED_ETB_MARKUP" as const, fixedEtbMarkup: 10 };
    expect(pricingRuleSchema.safeParse(rule).success).toBe(false);
    expect(pricingRuleSchema.safeParse({ ...rule, minimumProfitEtb: null, cashbackPercent: null }).success).toBe(true);
  });
});

describe("scheduled cashback", () => {
  const rule = card({
    cashbackPercent: 0,
    promo: { percent: 20, from: "2026-12-01T00:00:00.000Z", until: "2026-12-15T00:00:00.000Z" },
  });
  it("uses the promotion inside its dates and the normal % outside", () => {
    expect(activeCashbackPercent(rule, new Date("2026-11-30T23:59:59Z"))).toBe(0);
    expect(activeCashbackPercent(rule, new Date("2026-12-01T00:00:00Z"))).toBe(20);
    expect(activeCashbackPercent(rule, new Date("2026-12-14T23:59:59Z"))).toBe(20);
    expect(activeCashbackPercent(rule, new Date("2026-12-15T00:00:00Z"))).toBe(0);
  });
  it("changes the price only while it runs", () => {
    const inside = price(10, [defaultRule, rule], new Date("2026-12-05T00:00:00Z")),
      outside = price(10, [defaultRule, rule], new Date("2027-01-05T00:00:00Z"));
    expect(inside.cashback).toBeCloseTo(390, 6);
    expect(outside.cashback).toBe(0);
    expect(inside.final).toBeLessThan(outside.final);
  });
  it("needs both dates, in order", () => {
    expect(pricingRuleSchema.safeParse({ ...rule, cashbackPromoUntil: null }).success).toBe(false);
    expect(pricingRuleSchema.safeParse({ ...rule, cashbackPromoUntil: rule.cashbackPromoFrom }).success).toBe(false);
    expect(pricingRuleSchema.safeParse(rule).success).toBe(true);
  });
});

describe("the Epic card", () => {
  it("starts at 5% and 200 ETB, rounding up to 10, cashback 0", () => {
    expect(EPIC_STARTING_VALUES).toMatchObject({ percentageMarkup: 5, minimumProfitEtb: 200, cashbackPercent: 0, roundingMode: "UP", roundingIncrement: 10 });
    const rule = card();
    expect(rule.id).toBe(EPIC_CARD_RULE_ID);
    expect(pricingRuleSchema.safeParse(rule).success).toBe(true);
  });
  it("takes precedence over the bands but not over a game's own rule", () => {
    const rules = [...seed.pricingRules, card()];
    expect(calculateGameEtbPrice(game(1.31), rules, settings).ruleId).toBe(EPIC_CARD_RULE_ID);
    const own = { ...defaultRule, id: "own", gameId: "g-1.31", percentageMarkup: 90, priority: 1 };
    expect(calculateGameEtbPrice(game(1.31), [...rules, own], settings).ruleId).toBe("own");
  });
  it("switching it off brings the older rules back", () => {
    const off = { ...card(), isEnabled: false };
    expect(calculateGameEtbPrice(game(1.31), [...seed.pricingRules, off], settings).ruleId).not.toBe(EPIC_CARD_RULE_ID);
  });
  it("a saved card reads back into the same values", () => {
    const input = { percentageMarkup: 7, minimumProfitEtb: 150, cashbackPercent: 4, promo: { percent: 15, from: "2026-12-01T00:00:00.000Z", until: "2026-12-10T00:00:00.000Z" }, roundingMode: "NEAREST" as const, roundingIncrement: 5, isEnabled: true };
    expect(epicCardValues(buildEpicCardRule(undefined, input, "epic", "a"))).toEqual(input);
  });
  it("rejects nonsense", () => {
    const ok = { ...epicCardValues(undefined) };
    expect(epicCardSchema.safeParse({ ...ok, percentageMarkup: -1 }).success).toBe(false);
    expect(epicCardSchema.safeParse({ ...ok, cashbackPercent: 51 }).success).toBe(false);
    expect(epicCardSchema.safeParse({ ...ok, minimumProfitEtb: -5 }).success).toBe(false);
  });
});

describe("impact preview", () => {
  const games = [0.5, 1.31, 9.99, 19.99, 59.99, 0].map((usd) => game(usd));
  it("counts changes, ignores free and manual games, and stores nothing", () => {
    const manual = { ...game(5), id: "m", manualEtbPrice: 700 };
    const preview = previewEpicPricing({
      games: [...games, manual],
      rules: seed.pricingRules,
      settings,
      candidate: card(),
    });
    expect(preview.games).toBe(5);
    expect(preview.changed + preview.unchanged).toBe(5);
    expect(preview.belowCost).toBe(0);
    expect(preview.thinMargin).toBe(0);
    expect(preview.averageProfitAfter).toBeGreaterThanOrEqual(200);
  });
  it("shows no change when the card reproduces today's single default rule", () => {
    const rules = [defaultRule];
    const same = { ...card({ percentageMarkup: 20, minimumProfitEtb: 0, roundingMode: "NEAREST" }), minimumFinalEtb: defaultRule.minimumFinalEtb };
    const preview = previewEpicPricing({ games, rules, settings, candidate: same });
    expect(preview.changed).toBe(0);
  });
  it("flags games sold below cost", () => {
    const preview = previewEpicPricing({
      games,
      rules: seed.pricingRules,
      settings,
      candidate: card({ percentageMarkup: 0, minimumProfitEtb: 0, cashbackPercent: 20, roundingMode: "DOWN" }),
    });
    expect(preview.belowCost).toBeGreaterThan(0);
  });
});
