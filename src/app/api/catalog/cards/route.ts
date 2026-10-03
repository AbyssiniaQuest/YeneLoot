import { readStorefrontState, browseCatalogRange } from "@/server/catalog";
import { gameCardData } from "@/lib/game-card";
import { CATALOG_PAGE_SIZE } from "@/lib/catalog-paging";

const whole = (value: string | null, max: number) =>
  Math.min(max, Math.max(0, Math.floor(Number(value)) || 0));

// Card-ready catalog slices for the progressive /games grid.
export async function GET(request: Request) {
  const state = await readStorefrontState();
  if (state.settings.maintenanceMode)
    return Response.json({ items: [], total: 0 }, { status: 503 });
  const params = new URL(request.url).searchParams;
  const offset = whole(params.get("offset"), 100000 * 12);
  const limit = params.has("limit")
    ? Math.max(1, whole(params.get("limit"), CATALOG_PAGE_SIZE))
    : CATALOG_PAGE_SIZE;
  const filters = new URLSearchParams(params);
  for (const key of ["offset", "limit", "page"]) filters.delete(key);
  const result = await browseCatalogRange(filters, offset, limit, state);
  return Response.json(
    {
      total: result.total,
      items: result.items.map((g) => gameCardData(g, state)),
    },
    { headers: { "Cache-Control": "no-store" } },
  );
}
