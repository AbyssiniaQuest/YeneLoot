import "server-only";
import type { Game, State } from "@/lib/types";
import { uniqueGames, wholeRows } from "@/lib/discovery";
import { browseCatalog } from "./catalog";
import { publicRead } from "./public-cache";
import { moreDiscoveryProducts } from "./discovery";

export const HOME_GENRE_SHELVES = [
  { genre: "Action", eyebrow: "ACTION", title: "Action that hits hard" },
  { genre: "RPG", eyebrow: "ROLE-PLAYING", title: "Epic RPG adventures" },
  { genre: "Shooter", eyebrow: "SHOOTERS", title: "Step into the firefight" },
  { genre: "Open World", eyebrow: "OPEN WORLD", title: "Worlds to get lost in" },
] as const;

const none: Game[] = [];

// A short, price-sorted slice of the catalog. The home page never fails because
// one shelf could not load: a missing shelf is simply left out.
async function feed(
  state: State,
  filters: Record<string, string>,
  page = 1,
): Promise<Game[]> {
  try {
    const params = new URLSearchParams({ ...filters, page: String(page) });
    const result = await browseCatalog(params, state);
    if (result.items.length || !params.has("min")) return result.items;
    params.delete("min");
    return (await browseCatalog(params, state)).items;
  } catch {
    return none;
  }
}

// The biggest discounts on games that are worth a shopper's attention.
export const bigDeals = (state: State, page = 1) =>
  feed(state, { discount: "true", sort: "discount", min: "1000" }, page);

// How many games the store lists. It only feeds a headline, so it is cached for
// ten minutes and a failed lookup just falls back to generic wording.
export const catalogTotal = (state: State): Promise<number> =>
  publicRead(
    "home:catalog-total",
    async () => (await browseCatalog(new URLSearchParams(), state)).total,
    600000,
  ).catch(() => 0);

export async function homeShelves(state: State, used: Game[]) {
  const [more, spare, ...genres] = await Promise.all([
    moreDiscoveryProducts(state).catch(() => ({
      hero: none,
      deals: none,
      favorites: none,
    })),
    bigDeals(state, 2),
    ...HOME_GENRE_SHELVES.map((s) =>
      feed(state, {
        genre: s.genre,
        discount: "true",
        sort: "discount",
        min: "1000",
      }),
    ),
  ]);
  const taken = [...used];
  const favorites = wholeRows(
    uniqueGames([more.hero, more.favorites, more.deals, spare], taken),
    12,
  );
  taken.push(...favorites);
  const shelves = HOME_GENRE_SHELVES.map((shelf, index) => {
    const games = wholeRows(uniqueGames([genres[index]], taken), 6);
    taken.push(...games);
    return { ...shelf, games };
  }).filter((shelf) => shelf.games.length >= 6);
  return { favorites, shelves };
}
