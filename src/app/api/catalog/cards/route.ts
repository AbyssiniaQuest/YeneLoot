import { readStorefrontState, browseCatalogRange } from "@/server/catalog";
import { gameCardData } from "@/lib/game-card";
import { CATALOG_PAGE_SIZE } from "@/lib/catalog-paging";
import { limitResponse } from "@/server/route-limits";

// Whole numbers only ("0x10", "1e3" and "-5" count as absent), clamped.
const whole = (value: string | null, max: number) =>
  /^\d{1,9}$/.test(value ?? "") ? Math.min(max, Number(value)) : 0;

// Card-ready catalog slices for the progressive /games grid.
export async function GET(request: Request) {
  const limited = await limitResponse(request, {
    key: "catalog-cards",
    store: "memory",
    perIp: [240, 60],
  });
  if (limited) return limited;
  const state = await readStorefrontState();
  if (state.settings.maintenanceMode)
    return Response.json({ items: [], total: 0 }, { status: 503 });
  const params = new URL(request.url).searchParams;
  const offset = whole(params.get("offset"), 100000 * 12);
  const limit = params.has("limit")
    ? Math.max(1, whole(params.get("limit"), CATALOG_PAGE_SIZE))
    : CATALOG_PAGE_SIZE;
  // browseCatalogRange whitelists the filters; offset, limit and page are
  // handled here and never reach the cache key.
  const result = await browseCatalogRange(params, offset, limit, state);
  return Response.json(
    {
      total: result.total,
      items: result.items.map((g) => gameCardData(g, state)),
    },
    { headers: { "Cache-Control": "no-store" } },
  );
}
