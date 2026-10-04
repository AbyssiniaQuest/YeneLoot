import { beforeEach, describe, expect, it, vi } from "vitest";
import { createSeed } from "../src/lib/seed";
import type { State } from "../src/lib/types";
const fixture = vi.hoisted(() => ({
  state: null as State | null,
  getGame: vi.fn(),
}));
vi.mock("../src/server/catalog", () => ({
  readStorefrontState: async () => structuredClone(fixture.state),
  catalogGame: async (id: string) =>
    fixture.state!.games.find(
      (g) =>
        g.id === id &&
        fixture.state!.platforms.some(
          (p) => p.id === g.platformId && p.isEnabled,
        ),
    ) ?? null,
}));
vi.mock("../src/server/providers", () => ({
  catalogProvider: () => ({ getGame: fixture.getGame }),
}));
vi.mock("../src/server/repository", () => ({
  mutateState: async (fn: (state: State) => unknown) => fn(fixture.state!),
  readState: async () => fixture.state,
  supabaseConfigured: () => false,
}));
import {
  verifyCheckoutPrices,
  applyVerifiedPrices,
  refreshCachedGamePrice,
  existingCheckout,
  priceDropNeedsReview,
} from "../src/server/catalog-prices";
describe("provider price verification", () => {
  beforeEach(() => {
    fixture.state = createSeed();
    fixture.getGame.mockReset();
    fixture.getGame.mockImplementation(async (id) =>
      structuredClone(fixture.state!.games.find((g) => g.externalId === id)),
    );
  });
  it("always checks the live source at checkout even inside the price TTL", async () => {
    const s = fixture.state!,
      game = s.games[0];
    game.lastSyncedAt = new Date().toISOString();
    await refreshCachedGamePrice(game, s);
    expect(fixture.getGame).not.toHaveBeenCalled();
    const verified = await verifyCheckoutPrices([game.id]);
    expect(fixture.getGame).toHaveBeenCalledTimes(1);
    expect(verified).toHaveLength(1);
  });
  it("updates changed prices but requires review before creating any order", async () => {
    const game = fixture.state!.games[0];
    game.manualEtbPrice = null;
    fixture.getGame.mockResolvedValue({
      ...game,
      originalUsdPrice: 99,
      saleUsdPrice: null,
    });
    const orders = fixture.state!.orders.length;
    await expect(verifyCheckoutPrices([game.id])).rejects.toThrow(
      /price changed/,
    );
    expect(game.originalUsdPrice).toBe(99);
    expect(fixture.state!.orders).toHaveLength(orders);
  });
  it("fails closed on upstream errors or disabled providers", async () => {
    fixture.getGame.mockRejectedValue(new Error("offline"));
    await expect(
      verifyCheckoutPrices([fixture.state!.games[0].id]),
    ).rejects.toThrow(/verify/);
    fixture.state!.platforms[0].isEnabled = false;
    await expect(
      verifyCheckoutPrices([fixture.state!.games[0].id]),
    ).rejects.toThrow(/unavailable/);
  });
  it("preserves manual prices and flags changed source prices for admin review", async () => {
    const game = fixture.state!.games[0];
    game.manualEtbPrice = 777;
    fixture.getGame.mockResolvedValue({ ...game, originalUsdPrice: 99, saleUsdPrice: null });
    await verifyCheckoutPrices([game.id]);
    expect(game.manualEtbPrice).toBe(777);
    expect(fixture.state!.priceChanges.at(-1)?.reviewStatus).toBe("UNREVIEWED");
  });
  it("rechecks provider status and verification age before the order transaction", async () => {
    const s = fixture.state!,
      verified = await verifyCheckoutPrices([s.games[0].id]);
    s.platforms[0].isEnabled = false;
    expect(() => applyVerifiedPrices(s, verified)).toThrow(/unavailable/);
    s.platforms[0].isEnabled = true;
    verified[0].verifiedAt = 0;
    expect(() => applyVerifiedPrices(s, verified)).toThrow(/expired/);
  });
  it("recognizes an idempotent retry without another source lookup", async () => {
    const s = fixture.state!;
    expect(await existingCheckout(s.orders[0].idempotencyKey)).toBe(true);
    expect(fixture.getGame).not.toHaveBeenCalled();
  });
});

describe("upstream price drop guard", () => {
  const drop = { originalUsdPrice: 10, saleUsdPrice: null, discountStartsAt: null, discountEndsAt: null };
  beforeEach(() => {
    fixture.state = createSeed();
    fixture.getGame.mockReset();
  });
  it("holds back a drop of more than 60 percent, keeps the old price and raises one alert", async () => {
    const game = fixture.state!.games[0],
      before = { o: game.originalUsdPrice, s: game.saleUsdPrice };
    game.manualEtbPrice = null;
    fixture.getGame.mockResolvedValue({ ...game, ...drop });
    const alerts = fixture.state!.priceChanges.length;
    // The order continues at the previous price: no "price changed" error.
    await expect(verifyCheckoutPrices([game.id])).resolves.toHaveLength(1);
    expect(game.originalUsdPrice).toBe(before.o);
    expect(game.saleUsdPrice).toBe(before.s);
    expect(fixture.state!.priceChanges).toHaveLength(alerts + 1);
    const alert = fixture.state!.priceChanges.at(-1)!;
    expect(alert.reviewStatus).toBe("UNREVIEWED");
    expect(alert.newOriginalUsd).toBe(10);
    // Same upstream price again: no duplicate alert.
    await verifyCheckoutPrices([game.id]);
    expect(fixture.state!.priceChanges).toHaveLength(alerts + 1);
  });
  it("applies a moderate drop as before", async () => {
    const game = fixture.state!.games[0];
    game.manualEtbPrice = null;
    fixture.getGame.mockResolvedValue({ ...game, originalUsdPrice: 20, saleUsdPrice: null });
    await expect(verifyCheckoutPrices([game.id])).rejects.toThrow(/price changed/);
    expect(game.originalUsdPrice).toBe(20);
  });
  it("applies the live price when there is no previous verified price", () => {
    const game = fixture.state!.games[0];
    game.lastSyncedAt = null as never;
    game.lastPriceCheckedAt = null as never;
    expect(priceDropNeedsReview(game, drop, fixture.state!)).toBe(false);
  });
  it("accepts exactly the price staff already dismissed", () => {
    const s = fixture.state!,
      game = s.games[0];
    expect(priceDropNeedsReview(game, drop, s)).toBe(true);
    s.priceChanges.push({
      id: "pc-1",
      gameId: game.id,
      oldOriginalUsd: game.originalUsdPrice,
      newOriginalUsd: 10,
      oldSaleUsd: game.saleUsdPrice,
      newSaleUsd: null,
      detectedAt: new Date().toISOString(),
      reviewStatus: "DISMISSED",
      reviewedBy: "admin",
      reviewedAt: new Date().toISOString(),
    });
    expect(priceDropNeedsReview(game, drop, s)).toBe(false);
    // a different (even lower) price is held again
    expect(priceDropNeedsReview(game, { ...drop, originalUsdPrice: 5 }, s)).toBe(true);
  });
  it("honours a custom review percentage", () => {
    const s = fixture.state!,
      game = s.games[0];
    s.settings.priceDropReviewPercent = 90;
    expect(priceDropNeedsReview(game, drop, s)).toBe(false);
    s.settings.priceDropReviewPercent = 30;
    expect(priceDropNeedsReview(game, { ...drop, originalUsdPrice: 15 }, s)).toBe(true);
  });
});
