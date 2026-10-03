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

export function catalogParams(input: URLSearchParams) {
  const params = new URLSearchParams(input);
  params.set(
    "page",
    String(
      Math.min(
        100000,
        Math.max(1, Math.floor(Number(params.get("page"))) || 1),
      ),
    ),
  );
  params.set("q", (params.get("q") ?? "").slice(0, 100));
  for (const key of ["min", "max"])
    if (
      params.has(key) &&
      (!Number.isFinite(Number(params.get(key))) || Number(params.get(key)) < 0)
    )
      params.delete(key);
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
