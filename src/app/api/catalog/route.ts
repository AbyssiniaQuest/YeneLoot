import { readStorefrontState, browseCatalog } from "@/server/catalog";
import { limitResponse } from "@/server/route-limits";
export async function GET(request: Request) {
  // Search-as-you-type calls this several times a second, and customers share
  // addresses, so the per-address cap is high. Counted in this server's memory:
  // no database call for a public read.
  const limited = await limitResponse(request, {
    key: "catalog",
    store: "memory",
    perIp: [300, 60],
  });
  if (limited) return limited;
  const state = await readStorefrontState();
  if (state.settings.maintenanceMode)
    return Response.json({ items: [] }, { status: 503 });
  // browseCatalog whitelists and normalises the query string itself, so
  // unknown keys can never make a cache entry of their own.
  const result = await browseCatalog(new URL(request.url).searchParams, state);
  return Response.json(
    {
      ...result,
      items: result.items.map((g) => ({
        id: g.id,
        title: g.title,
        slug: g.slug,
        coverImage: g.coverImage,
        price: g.price.final,
        originalUsdPrice: g.originalUsdPrice,
        sourcePrice: g.sourcePrice,
      })),
    },
    { headers: { "Cache-Control": "no-store" } },
  );
}
