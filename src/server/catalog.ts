import "server-only";
import { publicRead } from "./public-cache";
import { cache } from "react";
import { createSeed } from "@/lib/seed";
import type { Game, State } from "@/lib/types";
import { isPublicGame, queryCatalog } from "@/lib/business";
import { calculateGameEtbPrice, getActiveSourcePrice } from "@/lib/pricing";
import { CATALOG_DB_PAGE } from "@/lib/catalog-paging";
import { readState, serviceClient, supabaseConfigured } from "./repository";

export const readStorefrontState = cache(async (): Promise<State> => {
  if (!supabaseConfigured()) return readState();
  const data = await publicRead(
    "storefront",
    async () => {
      const { data, error } = await serviceClient().rpc(
        "read_storefront_state",
      );
      if (error) throw new Error("Storefront database unavailable");
      return data;
    },
    5000,
  );

  // Empty collections satisfy legacy presentation helpers without loading private
  // orders, chat, or the game catalog into every storefront request.
  const empty = Object.fromEntries(
    Object.entries(createSeed()).map(([key, value]) => [
      key,
      Array.isArray(value) ? [] : value,
    ]),
  );
  return { ...empty, ...data } as State;
});

const CATALOG_SORTS = new Set([
  "featured",
  "newest",
  "price-asc",
  "price-desc",
  "discount",
  "alphabetical",
]);
// Plain non-negative numbers only: "0x10", "1e3", "-1" or "Infinity" would pass
// a bare Number() check but make the database reject the query.
const PRICE_NUMBER = /^\d{1,9}(\.\d{1,2})?$/;
const text = (value: string | null, max: number) =>
  (value ?? "").trim().slice(0, max);
/**
 * The only filters the catalog understands, normalised: unknown keys are
 * dropped, numbers are validated strictly and values are clamped, so no
 * combination of query-string tricks can create a cache entry of its own or
 * reach the database as something unexpected. Keys are added in a fixed order
 * so equal searches share one cache entry.
 */
export function catalogParams(input: URLSearchParams) {
  const params = new URLSearchParams(),
    page = input.get("page") ?? "";
  params.set(
    "page",
    /^\d{1,6}$/.test(page.trim())
      ? String(Math.min(100000, Math.max(1, Number(page))))
      : "1",
  );
  params.set("q", text(input.get("q"), 100));
  for (const [key, max] of [
    ["genre", 100],
    ["platform", 100],
    ["publisher", 150],
  ] as const) {
    const value = text(input.get(key), max);
    if (value) params.set(key, value);
  }
  for (const key of ["featured", "top", "discount"])
    if (input.get(key) === "true") params.set(key, "true");
  const sort = text(input.get("sort"), 20);
  if (CATALOG_SORTS.has(sort)) params.set("sort", sort);
  for (const key of ["min", "max"]) {
    const value = text(input.get(key), 12);
    if (PRICE_NUMBER.test(value)) params.set(key, String(Number(value)));
  }
  return params;
}
export async function browseCatalog(input: URLSearchParams, state?: State) {
  const s = state ?? (await readStorefrontState()),
    params = catalogParams(input);
  if (!supabaseConfigured()) {
    const filtered = {
      ...s,
      games: s.games.filter(
        (g) =>
          (params.get("featured") !== "true" || g.isFeatured) &&
          (params.get("top") !== "true" || g.isTopSeller),
      ),
    };
    return queryCatalog(filtered, params);
  }
  const { data } = await publicRead(
    "catalog:" + params.toString(),
    async () => {
      const result = await serviceClient().rpc("query_catalog", {
        params: Object.fromEntries(params),
      });
      if (result.error) throw new Error("Catalog database unavailable");
      return result;
    },
    60000,
  );

  return {
    ...data,
    items: (data.items as Game[])
      .filter((g) =>
        s.platforms.some((p) => p.id === g.platformId && p.isEnabled),
      )
      .map((g) => ({
        ...g,
        description: "",
        screenshots: [],
        requirements: [],
        sourceUrl: "",
        fulfillmentInstructions: "",
        price: calculateGameEtbPrice(g, s.pricingRules, s.settings),
        sourcePrice: getActiveSourcePrice(g),
      })),
  } as ReturnType<typeof queryCatalog>;
}
// Returns `limit` games starting at `offset` (0-based) by stitching the fixed
// database pages together. Each database page is cached on its own, so the first
// paint and the follow-up request share most of their work.
export async function browseCatalogRange(
  input: URLSearchParams,
  offset: number,
  limit: number,
  state?: State,
) {
  const s = state ?? (await readStorefrontState());
  const base = catalogParams(input);
  const first = Math.floor(offset / CATALOG_DB_PAGE) + 1;
  const last = Math.floor((offset + limit - 1) / CATALOG_DB_PAGE) + 1;
  const pages = await Promise.all(
    Array.from({ length: last - first + 1 }, (_, i) => {
      const params = new URLSearchParams(base);
      params.set("page", String(first + i));
      return browseCatalog(params, s);
    }),
  );
  const seen = new Set<string>();
  const items = pages
    .flatMap((page) => page.items)
    .filter((g) => !seen.has(g.id) && seen.add(g.id));
  const skip = offset - (first - 1) * CATALOG_DB_PAGE;
  return { items: items.slice(skip, skip + limit), total: pages[0].total };
}
export async function catalogFacets(
  state: State,
): Promise<{ genres: string[]; publishers: string[] }> {
  if (!supabaseConfigured()) {
    const games = state.games.filter(
      (g) =>
        isPublicGame(g, state.settings) &&
        state.platforms.some((p) => p.id === g.platformId && p.isEnabled),
    );
    return {
      genres: [...new Set(games.flatMap((g) => g.genres))].sort(),
      publishers: [...new Set(games.map((g) => g.publisher))].sort(),
    };
  }
  const { data, error } = await publicRead(
    "facets",
    async () => {
      const result = await serviceClient().rpc("catalog_facets");
      if (result.error) throw new Error("Catalog filters unavailable");
      return result;
    },
    60000,
  );
  if (error) throw new Error("Catalog filters unavailable");
  return data;
}
export async function catalogGame(
  value: string,
  field: "id" | "slug" = "id",
  state?: State,
): Promise<Game | null> {
  // A real id or slug is short; anything longer would only fill the cache.
  if (!value || value.length > 200) return null;
  const s = state ?? (await readStorefrontState());
  let game: Game | undefined;
  if (!supabaseConfigured()) game = s.games.find((g) => g[field] === value);
  else {
    const { data } = await publicRead(
      "game:" + field + ":" + value,
      async () => {
        const result = await serviceClient()
          .from("games")
          .select("data")
          .eq(field, value)
          .maybeSingle();
        if (result.error) throw new Error("Game temporarily unavailable");
        return result;
      },
    );
    game = data?.data;
  }
  return game &&
    isPublicGame(game, s.settings) &&
    s.platforms.some((p) => p.id === game.platformId && p.isEnabled)
    ? game
    : null;
}
