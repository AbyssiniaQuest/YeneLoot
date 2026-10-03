import type { Game, State } from "./types";
import {
  calculateGameEtbPrice,
  getActiveSourcePrice,
  originalGameEtbPrice,
} from "./pricing";
import type { GameCardData } from "@/components/game-card-view";

type CardState = Pick<State, "settings" | "pricingRules"> &
  Partial<Pick<State, "platforms">>;

// Pure read-only projection of a game into what a catalog card displays. The
// price itself still comes from the shared pricing module, unchanged.
export function gameCardData(game: Game, state: CardState): GameCardData {
  const price = calculateGameEtbPrice(game, state.pricingRules, state.settings);
  const source = getActiveSourcePrice(game);
  const discount = Math.round((1 - source / game.originalUsdPrice) * 100);
  return {
    id: game.id,
    slug: game.slug,
    title: game.title,
    image: game.cardImage || game.coverImage,
    cover: game.coverImage,
    platform: state.platforms?.find((p) => p.id === game.platformId)?.name ?? "",
    discount: Number.isFinite(discount) ? discount : 0,
    originalEtb: originalGameEtbPrice(game, state.pricingRules, state.settings),
    price: price.final,
  };
}
