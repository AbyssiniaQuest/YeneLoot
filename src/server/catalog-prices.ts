import "server-only";
import { randomUUID } from "node:crypto";
import type { Game, State } from "@/lib/types";
import { providerAdapter } from "@/lib/catalog-providers";
import { calculateGameEtbPrice, getActiveSourcePrice } from "@/lib/pricing";
import { catalogGame, readStorefrontState } from "./catalog";
import { catalogProvider } from "./providers";
import {
  mutateState,
  readState,
  serviceClient,
  supabaseConfigured,
} from "./repository";

export async function existingCheckout(key: string, cart = false) {
  if (!supabaseConfigured()) {
    const s = await readState();
    return (cart ? s.purchaseRequests : s.orders).some(
      (o) => o.idempotencyKey === key,
    );
  }
  const { data, error } = await serviceClient()
    .from(cart ? "purchase_requests" : "orders")
    .select("id")
    .eq(cart ? "idempotencyKey" : "data->>idempotencyKey", key)
    .limit(1);
  if (error) throw new Error("Could not check existing order. Please retry");
  return Boolean(data?.length);
}

type VerifiedPrice = {
  id: string;
  providerId: string;
  game: Game;
  verifiedAt: number;
  /** The live upstream game when its price drop was held back for review. */
  upstream?: Game;
};
const priceFields = [
  "originalUsdPrice",
  "saleUsdPrice",
  "discountPercent",
  "discountStartsAt",
  "discountEndsAt",
  "lastSourceOriginalUsd",
  "lastSourceSaleUsd",
  "lastSyncedAt",
  "lastPriceCheckedAt",
] as const;

async function livePrice(game: Game, state: State): Promise<VerifiedPrice> {
  const provider = state.platforms.find(
    (p) => p.id === game.platformId && p.isEnabled,
  );
  if (!provider) throw new Error("This provider is unavailable");
  // Merchant-managed products have no upstream source; require an explicit fixed price.
  if (providerAdapter(provider) === "manual") {
    if (!(game.manualEtbPrice && game.manualEtbPrice > 0))
      throw new Error(
        "This product needs a merchant price before it can be ordered",
      );
    return {
      id: game.id,
      providerId: provider.id,
      game,
      verifiedAt: Date.now(),
    };
  }
  let current: Game | null;
  try {
    current = await catalogProvider(provider).getGame(game.externalId);
  } catch {
    throw new Error(
      "We could not verify the current source price. Please try again shortly; no order was created.",
    );
  }
  if (
    !current ||
    !current.isSupported ||
    current.isBlocked ||
    current.externalId !== game.externalId ||
    getActiveSourcePrice(current) <= 0 ||
    !Number.isFinite(getActiveSourcePrice(current))
  )
    throw new Error("This product is no longer available at its source");
  const refreshed = { ...game };
  for (const key of priceFields)
    Object.assign(refreshed, { [key]: current[key] });
  refreshed.lastSyncedAt = new Date().toISOString();
  refreshed.lastPriceCheckedAt = refreshed.lastSyncedAt;
  return {
    id: game.id,
    providerId: provider.id,
    game: refreshed,
    verifiedAt: Date.now(),
  };
}

const REVIEWED_DROP = ["DISMISSED", "KEEP_MANUAL", "REMOVE_OVERRIDE"];
/**
 * Upstream price guard. A live price far below the last verified one (more
 * than `settings.priceDropReviewPercent`, default 60) is more likely a bad
 * upstream feed than a real sale, so it is not applied automatically. Staff
 * see it under "Needs attention"; resolving that alert (Dismiss) accepts the
 * new price on the next refresh. With no previous verified price there is
 * nothing to compare with and the live price is applied as before.
 */
export function priceDropNeedsReview(
  game: Game,
  live: Pick<
    Game,
    | "originalUsdPrice"
    | "saleUsdPrice"
    | "discountStartsAt"
    | "discountEndsAt"
  >,
  state: Pick<State, "settings" | "priceChanges">,
  now = new Date(),
) {
  const percent = state.settings.priceDropReviewPercent ?? 60;
  const previous = getActiveSourcePrice(game, now);
  if (
    !(game.lastPriceCheckedAt || game.lastSyncedAt) ||
    !Number.isFinite(previous) ||
    previous <= 0
  )
    return false;
  const next = getActiveSourcePrice(live, now);
  if (!Number.isFinite(next) || !(next < previous * (1 - percent / 100)))
    return false;
  // Staff already looked at exactly this price and accepted it.
  return !state.priceChanges.some(
    (c) =>
      c.gameId === game.id &&
      REVIEWED_DROP.includes(c.reviewStatus) &&
      c.newOriginalUsd === live.originalUsdPrice &&
      c.newSaleUsd === live.saleUsdPrice,
  );
}
export function applyVerifiedPrices(state: State, verified: VerifiedPrice[]) {
  for (const item of verified) {
    if (Date.now() - item.verifiedAt > 120000)
      throw new Error("Price verification expired. Please try checkout again");
    if (!state.platforms.some((p) => p.id === item.providerId && p.isEnabled))
      throw new Error("This provider is unavailable");
    const game = state.games.find((g) => g.id === item.id);
    if (
      !game ||
      game.externalId !== item.game.externalId ||
      game.platformId !== item.providerId
    )
      throw new Error("Product changed. Please refresh checkout");
    const live = item.upstream ?? item.game;
    if (priceDropNeedsReview(game, live, state)) {
      // Keep the previous verified price for this order and raise an
      // UNREVIEWED alert (once per distinct upstream price).
      if (
        !state.priceChanges.some(
          (c) =>
            c.gameId === game.id &&
            c.reviewStatus === "UNREVIEWED" &&
            c.newOriginalUsd === live.originalUsdPrice &&
            c.newSaleUsd === live.saleUsdPrice,
        )
      )
        state.priceChanges.push({
          id: randomUUID(),
          gameId: game.id,
          oldOriginalUsd: game.originalUsdPrice,
          newOriginalUsd: live.originalUsdPrice,
          oldSaleUsd: game.saleUsdPrice,
          newSaleUsd: live.saleUsdPrice,
          detectedAt: new Date(item.verifiedAt).toISOString(),
          reviewStatus: "UNREVIEWED",
          reviewedBy: null,
          reviewedAt: null,
        });
      item.upstream = live;
      item.game = { ...item.game };
      for (const key of priceFields)
        Object.assign(item.game, { [key]: game[key] });
      // The previous price is still the one in force; just note that the
      // source was checked, so browsing does not re-query it on every view.
      game.lastSyncedAt = new Date(item.verifiedAt).toISOString();
      game.lastPriceCheckedAt = game.lastSyncedAt;
      item.game.lastSyncedAt = game.lastSyncedAt;
      item.game.lastPriceCheckedAt = game.lastSyncedAt;
      continue;
    }
    if (
      game.originalUsdPrice !== item.game.originalUsdPrice ||
      game.saleUsdPrice !== item.game.saleUsdPrice
    ) {
      state.priceChanges.push({
        id: randomUUID(),
        gameId: game.id,
        oldOriginalUsd: game.originalUsdPrice,
        newOriginalUsd: item.game.originalUsdPrice,
        oldSaleUsd: game.saleUsdPrice,
        newSaleUsd: item.game.saleUsdPrice,
        detectedAt: new Date(item.verifiedAt).toISOString(),
        reviewStatus:
          game.manualEtbPrice !== null ? "UNREVIEWED" : "AUTO_APPLIED",
        reviewedBy: null,
        reviewedAt: null,
      });
    }
    for (const key of priceFields)
      Object.assign(game, { [key]: item.game[key] });
    game.lastSourceOriginalUsd = item.game.originalUsdPrice;
    game.lastSourceSaleUsd = item.game.saleUsdPrice;
    game.updatedAt = new Date(item.verifiedAt).toISOString();
    game.syncStatus = "OK";
  }
}
export async function verifyCheckoutPrices(ids: string[]) {
  if (!ids.length) return [];
  const state = await readStorefrontState(),
    verified: VerifiedPrice[] = [];
  // Bound concurrency to avoid bursts against upstream providers on a large cart.
  for (const id of [...new Set(ids)]) {
    const game = await catalogGame(id, "id", state);
    if (!game) throw new Error("A game in your cart is unavailable");
    verified.push(await livePrice(game, state));
  }
  let changed = false;
  await mutateState(
    (s) => {
      changed = verified.some((v) => {
        const previous = s.games.find((g) => g.id === v.id);
        // A held-back drop keeps the previous price, so nothing changed for
        // this customer and the order may continue at that price.
        if (previous && priceDropNeedsReview(previous, v.upstream ?? v.game, s))
          return false;
        return (
          !previous ||
          calculateGameEtbPrice(previous, s.pricingRules, s.settings).final !==
            calculateGameEtbPrice(
              {
                ...previous,
                originalUsdPrice: v.game.originalUsdPrice,
                saleUsdPrice: v.game.saleUsdPrice,
                discountStartsAt: v.game.discountStartsAt,
                discountEndsAt: v.game.discountEndsAt,
              },
              s.pricingRules,
              s.settings,
            ).final
        );
      });
      applyVerifiedPrices(s, verified);
    },
    { gameIds: ids },
  );
  if (changed)
    throw new Error(
      "The source price changed. Refresh checkout to review the updated total before ordering.",
    );
  return verified;
}

const refreshes = new Map<string, Promise<void>>();
export async function refreshCachedGamePrice(game: Game, state: State) {
  const provider = state.platforms.find(
    (p) => p.id === game.platformId && p.isEnabled,
  );
  if (
    !provider ||
    providerAdapter(provider) === "manual" ||
    Date.now() - Date.parse(game.lastSyncedAt || "1970-01-01") <
      (provider.priceTtlSeconds ?? 900) * 1000
  )
    return;
  if (refreshes.has(game.id)) return refreshes.get(game.id);
  const task = (async () => {
    try {
      const price = await livePrice(game, state);
      await mutateState((s) => applyVerifiedPrices(s, [price]), {
        gameIds: [game.id],
      });
    } catch {
      /* Browsing retains cached prices; checkout always fails closed. */
    }
  })().finally(() => refreshes.delete(game.id));
  refreshes.set(game.id, task);
  return task;
}
