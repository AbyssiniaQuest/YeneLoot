import { approveAvailability } from "../src/lib/manual-workflow";
import { describe, it, expect } from "vitest";
import { randomUUID } from "node:crypto";
import { createSeed, defaultRule } from "../src/lib/seed";
import {
  calculateGameEtbPrice,
  findMatchingPricingRule,
  getActiveSourcePrice,
  roundEtb,
  calculateFortniteEtbPrice,
  overlappingRules,
} from "../src/lib/pricing";
import {
  isPublicGame,
  isPublicShopItem,
  searchGames,
  calculateEstimatedEligibility,
  buildCommunicationMessage,
  communicationUrl,
  calculateAnalytics,
  friendshipLabel,
} from "../src/lib/business";
import { createOrder, updateOrder } from "../src/lib/orders";
import { hasPermission } from "../src/lib/permissions";
import { applyCatalogSync } from "../src/server/providers";
import { checkoutSchema, pricingRuleSchema } from "../src/lib/validation";
import type { PricingRule } from "../src/lib/types";
const now = new Date("2026-09-19T12:00:00Z");
const seed = () => createSeed();
const input = () => ({
  orderType: "GAME" as const,
  productId: "game-1",
  epicUsername: "TestPlayer",
  telegramUsername: "test_player",
  acceptedPolicy: true,
  identityConfirmed: true,
  giftConfirmed: true,
  idempotencyKey: randomUUID(),
});
function price(rule: Partial<PricingRule>) {
  const s = seed(),
    g = { ...s.games[0], originalUsdPrice: 8, saleUsdPrice: null };
  return calculateGameEtbPrice(
    g,
    [{ ...defaultRule, ...rule }],
    s.settings,
    now,
  );
}
describe("pricing engine", () => {
  it("percentage pricing and nearest ten", () =>
    expect(price({ percentageMarkup: 35 }).final).toBe(2050));
  it("multiplier pricing", () =>
    expect(price({ pricingMethod: "MULTIPLIER", multiplier: 1.5 }).final).toBe(
      2280,
    ));
  it("fixed markup", () =>
    expect(
      price({ pricingMethod: "FIXED_ETB_MARKUP", fixedEtbMarkup: 100 }).final,
    ).toBe(1620));
  it("fixed selling price", () =>
    expect(
      price({ pricingMethod: "FIXED_ETB_PRICE", fixedEtbPrice: 2499 }).final,
    ).toBe(2500));
  it("combined explicit arithmetic", () =>
    expect(
      price({
        pricingMethod: "COMBINED",
        percentageMarkup: 10,
        multiplier: 1.2,
        fixedEtbMarkup: 200,
      }).final,
    ).toBe(2210));
  it("band matching", () => {
    const s = seed();
    expect(
      findMatchingPricingRule(
        { ...s.games[0], originalUsdPrice: 8, saleUsdPrice: null },
        s.pricingRules,
        now,
      )?.percentageMarkup,
    ).toBe(35);
  });
  it("individual game outranks specialized and band rules", () => {
    const s = seed(),
      g = s.games[0];
    const rules = [
      { ...defaultRule, id: "global", priority: 999 },
      {
        ...defaultRule,
        id: "band",
        minimumUsd: 0,
        maximumUsd: 100,
        priority: 999,
      },
      { ...defaultRule, id: "platform", platformId: "epic", priority: 1000 },
      { ...defaultRule, id: "game", gameId: g.id, priority: 1 },
    ];
    expect(findMatchingPricingRule(g, rules, now)?.id).toBe("game");
  });
  it("specialized rules outrank bands", () => {
    const s = seed();
    expect(
      findMatchingPricingRule(
        s.games[0],
        [
          { ...defaultRule, id: "band", minimumUsd: 0, priority: 99 },
          { ...defaultRule, id: "special", platformId: "epic", priority: 1 },
        ],
        now,
      )?.id,
    ).toBe("special");
  });
  it("higher priority wins within a tier", () => {
    const s = seed();
    expect(
      findMatchingPricingRule(
        s.games[0],
        [
          { ...defaultRule, id: "low", priority: 1 },
          { ...defaultRule, id: "high", priority: 2 },
        ],
        now,
      )?.id,
    ).toBe("high");
  });
  it("manual override stays exact", () => {
    const s = seed(),
      g = { ...s.games[0], manualEtbPrice: 6503 };
    expect(
      calculateGameEtbPrice(
        g,
        s.pricingRules,
        { ...s.settings, usdToEtbRate: 500 },
        now,
      ).final,
    ).toBe(6503);
  });
  it("active discount includes free promotions", () => {
    const g = {
      ...seed().games[0],
      saleUsdPrice: 0,
      discountEndsAt: "2026-10-01T00:00:00Z",
    };
    expect(getActiveSourcePrice(g, now)).toBe(0);
  });
  it("expired discount uses original", () => {
    const g = { ...seed().games[0], discountEndsAt: "2026-09-01T00:00:00Z" };
    expect(getActiveSourcePrice(g, now)).toBe(g.originalUsdPrice);
  });
  it("future discount is ignored", () => {
    const g = { ...seed().games[0], discountStartsAt: "2026-10-01T00:00:00Z" };
    expect(getActiveSourcePrice(g, now)).toBe(g.originalUsdPrice);
  });
  it("round modes", () => {
    expect(roundEtb(2347)).toBe(2350);
    expect(roundEtb(2341, "UP", 10)).toBe(2350);
    expect(roundEtb(2349, "DOWN", 10)).toBe(2340);
  });
  it("bounds apply after rounding", () =>
    expect(
      price({
        fixedEtbPrice: 1000,
        pricingMethod: "FIXED_ETB_PRICE",
        maximumFinalEtb: 995,
      }).final,
    ).toBe(995));
  it("detects overlaps without flagging disjoint bands", () => {
    expect(
      overlappingRules([
        { ...defaultRule, id: "a", minimumUsd: 0, maximumUsd: 10 },
        { ...defaultRule, id: "b", minimumUsd: 5, maximumUsd: 20 },
      ]),
    ).toHaveLength(1);
    expect(overlappingRules(seed().pricingRules)).toHaveLength(0);
  });
  it("validates required method parameters", () =>
    expect(
      pricingRuleSchema.safeParse({
        ...defaultRule,
        pricingMethod: "FIXED_ETB_PRICE",
        fixedEtbPrice: null,
      }).success,
    ).toBe(false));
});
describe("catalog and shop", () => {
  it("hides free games and temporary free sales", () => {
    const s = seed();
    expect(
      s.games
        .filter((g) => isPublicGame(g, s.settings))
        .some((g) => g.originalUsdPrice === 0),
    ).toBe(false);
    expect(isPublicGame({ ...s.games[0], saleUsdPrice: 0 }, s.settings)).toBe(
      false,
    );
  });
  it("approved-only mode", () => {
    const s = seed();
    expect(
      isPublicGame(
        { ...s.games[0], isApproved: false },
        { ...s.settings, catalogMode: "APPROVED_ONLY" },
      ),
    ).toBe(false);
  });
  it("all imported mode still excludes hidden games", () => {
    const s = seed();
    expect(isPublicGame({ ...s.games[0], isApproved: false }, s.settings)).toBe(
      true,
    );
    expect(isPublicGame({ ...s.games[0], isVisible: false }, s.settings)).toBe(
      false,
    );
  });
  it.each([
    ["assasin", "Assassin"],
    ["spidrman", "Spider-Man"],
    ["red ded", "Red Dead"],
    ["gta", "Grand Theft"],
  ])("fuzzy search %s", (q, title) =>
    expect(searchGames(seed().games, q)[0].title).toContain(title),
  );
  it("Fortnite one-to-one ETB conversion", () =>
    expect(calculateFortniteEtbPrice(500, seed().settings)).toBe(500));
  it("excludes individual items, categories, and sections", () => {
    const s = seed(),
      item = s.shopItems[0],
      base = {
        id: "e",
        createdAt: "",
        updatedAt: "",
        externalItemId: null,
        category: null,
        section: null,
        reason: "",
        isActive: true,
      };
    for (const filter of [
      { externalItemId: item.externalId },
      { category: item.category },
      { section: item.section },
    ])
      expect(isPublicShopItem(item, [{ ...base, ...filter }])).toBe(false);
  });
  it("source price change creates warning without altering override", () => {
    const s = seed(),
      g = s.games[5];
    applyCatalogSync(s, [{ ...g, originalUsdPrice: 79.99 }], "admin", now);
    expect(g.manualEtbPrice).toBe(6500);
    expect(s.priceChanges.at(-1)?.reviewStatus).toBe("UNREVIEWED");
  });
  it("updates stored provider content but preserves admin-edited content", () => {
    const s = seed(),
      game = s.games[0];
    game.contentLocked = false;
    applyCatalogSync(s, [{ ...game, title: "Provider title", description: "New provider details", requirements: [{ type: "MINIMUM", memory: "8 GB" }] }], "admin", now);
    expect(game.title).toBe("Provider title");
    expect(game.description).toBe("New provider details");
    expect(game.requirements[0]?.memory).toBe("8 GB");
    applyCatalogSync(s, [{ ...game, isSupported: false }], "admin", now);
    expect(game.isSupported).toBe(false);
    game.contentLocked = true;
    applyCatalogSync(s, [{ ...game, title: "Later title", description: "Do not replace" }], "admin", now);
    expect(game.title).toBe("Provider title");
    expect(game.description).toBe("New provider details");
  });
  it("keeps distinct provider IDs apart when their store slug collides", () => {
    const s = seed();
    const original = s.games[0];
    original.externalId = "real-epic-offer-one";
    const originalId = original.id;
    const originalDescription = original.description;
    const result = applyCatalogSync(s, [{
      ...original,
      externalId: "real-epic-offer-two",
      description: "Short catalog summary",
      syncStatus: "EGDATA_LIGHTWEIGHT",
    }], "admin", now);
    expect(result.created).toBe(1);
    expect(s.games.find((game) => game.id === originalId)?.externalId).toBe("real-epic-offer-one");
    expect(s.games.find((game) => game.externalId === "real-epic-offer-two")?.slug).not.toBe(original.slug);
    applyCatalogSync(s, [{
      ...original,
      description: "Brief summary",
      syncStatus: "EGDATA_LIGHTWEIGHT",
    }], "admin", now);
    expect(original.description).toBe(originalDescription);
  });
});
describe("orders, permissions, and analytics", () => {
  it("48-hour estimate never claims verified", () => {
    const sent = "2026-09-17T12:00:00.000Z",
      eligible = calculateEstimatedEligibility(sent);
    expect(eligible).toBe(now.toISOString());
    expect(friendshipLabel(eligible, null, now)).toContain(
      "Admin verification required",
    );
  });
  it("encodes communication URLs", () => {
    const s = seed(),
      o = createOrder(s, input(), "token", now),
      message = buildCommunicationMessage(o),
      url = communicationUrl(s.contactMethods[0], message);
    expect(new URL(url).searchParams.get("text")).toBe(message);
    expect(message).not.toMatch(/password|accessToken/);
  });
  it("saves immutable price snapshot", () => {
    const s = seed(),
      o = createOrder(s, input(), "token", now),
      total = o.etbTotal;
    s.settings.usdToEtbRate = 999;
    s.games[0].manualEtbPrice = 999;
    expect(o.etbTotal).toBe(total);
  });
  it("deduplicates repeated submission", () => {
    const s = seed(),
      i = input();
    const a = createOrder(s, i, "token", now),
      b = createOrder(s, i, "token", now);
    expect(a.id).toBe(b.id);
  });
  it("rejects client totals and status", () =>
    expect(
      checkoutSchema.safeParse({
        ...input(),
        etbTotal: 1,
        paymentStatus: "VERIFIED",
      }).success,
    ).toBe(false));
  it("rejects purchases of hidden products", () => {
    const s = seed();
    s.games[0].isVisible = false;
    expect(() => createOrder(s, input(), "token", now)).toThrow("unavailable");
  });
  it("permission matrix rejects order access for content managers", () => {
    expect(hasPermission("CONTENT_MANAGER", "orders")).toBe(false);
    expect(hasPermission("ORDER_MANAGER", "staff")).toBe(false);
    expect(hasPermission("SUPER_ADMIN", "staff")).toBe(true);
  });
  it("fulfillment requires verified payment", () => {
    const s = seed(),
      o = createOrder(s, input(), "token", now);
    expect(() =>
      updateOrder(s, { orderId: o.id, action: "complete" }, s.staff[0], now),
    ).toThrow("Verify payment");
  });
  it("complete checkout operational flow", () => {
    const s = seed(),
      o = createOrder(s, input(), "token", now);
    approveAvailability(s, o, s.staff[0], true, "Test availability", now);
    updateOrder(
      s,
      { orderId: o.id, action: "verify-payment", reference: "REF123" },
      s.staff[0],
      now,
    );
    updateOrder(s, { orderId: o.id, action: "processing" }, s.staff[0], now);
    updateOrder(s, { orderId: o.id, action: "complete" }, s.staff[0], now);
    expect(o.status).toBe("COMPLETED");
    expect(s.orderHistory.filter((h) => h.orderId === o.id)).toHaveLength(4);
  });
  it("refunds require verified payment and cannot exceed paid total", () => {
    const s = seed(),
      o = createOrder(s, input(), "token", now);
    expect(() =>
      updateOrder(
        s,
        {
          orderId: o.id,
          action: "refund",
          amount: 1,
          reason: "CUSTOMER_REQUEST",
        },
        s.staff[0],
        now,
      ),
    ).toThrow("verified");
    approveAvailability(s, o, s.staff[0], true, "Test availability", now);
    updateOrder(
      s,
      { orderId: o.id, action: "verify-payment" },
      s.staff[0],
      now,
    );
    expect(() =>
      updateOrder(
        s,
        {
          orderId: o.id,
          action: "refund",
          amount: o.etbTotal + 1,
          reason: "CUSTOMER_REQUEST",
        },
        s.staff[0],
        now,
      ),
    ).toThrow("exceeds");
  });
  it("records manual refunds and reference", () => {
    const s = seed(),
      o = createOrder(s, input(), "token", now);
    approveAvailability(s, o, s.staff[0], true, "Test availability", now);
    updateOrder(
      s,
      { orderId: o.id, action: "verify-payment" },
      s.staff[0],
      now,
    );
    updateOrder(
      s,
      {
        orderId: o.id,
        action: "refund",
        amount: o.etbTotal,
        reason: "CUSTOMER_REQUEST",
      },
      s.staff[0],
      now,
    );
    const refund = s.refunds.at(-1)!;
    expect(() =>
      updateOrder(
        s,
        { orderId: o.id, action: "complete-refund", refundId: refund.id },
        s.staff[0],
        now,
      ),
    ).toThrow("reference");
    updateOrder(
      s,
      {
        orderId: o.id,
        action: "complete-refund",
        refundId: refund.id,
        reference: "BANK-REFUND",
      },
      s.staff[0],
      now,
    );
    expect(o.status).toBe("REFUNDED");
  });
  it("analytics counts verified totals and completed refunds only", () => {
    const s = seed();
    s.orders = [];
    s.refunds = [];
    const a = createOrder(s, input(), "a", now);
    createOrder(s, input(), "b", now);
    approveAvailability(s, a, s.staff[0], true, "Test availability", now);
    updateOrder(
      s,
      { orderId: a.id, action: "verify-payment" },
      s.staff[0],
      now,
    );
    const stats = calculateAnalytics(s);
    expect(stats.orderCount).toBe(2);
    expect(stats.revenue).toBe(a.etbTotal);
    expect(stats.averageOrderValue).toBe(a.etbTotal);
    expect(stats.estimatedProfit).toBe(null);
  });
});
