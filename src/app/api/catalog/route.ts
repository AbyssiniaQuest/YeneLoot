import { readStorefrontState, browseCatalog } from "@/server/catalog";
export async function GET(request: Request) {
  const state = await readStorefrontState();
  if (state.settings.maintenanceMode)
    return Response.json({ items: [] }, { status: 503 });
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
