import { requireAdmin } from "@/server/auth";
import { readState, serviceClient, supabaseConfigured } from "@/server/repository";
import { apiError } from "@/server/http";
export async function GET(request: Request) {
  try {
    await requireAdmin("pricing");
    const q = (new URL(request.url).searchParams.get("q") ?? "").slice(0, 100);
    let items: { id: string; title: string }[];
    if (supabaseConfigured()) {
      let query = serviceClient().from("catalog_index").select("id,title").order("title").limit(20);
      const terms = q.toLowerCase().match(/[\p{L}\p{N}]+/gu);
      if (terms?.length) query = query.textSearch("search_document", terms.map((t) => `${t}:*`).join(" & "), { config: "simple" });
      const { data, error } = await query;
      if (error) throw new Error("Catalog search unavailable");
      items = data;
    } else items = (await readState()).games.filter((g) => g.title.toLowerCase().includes(q.toLowerCase())).slice(0, 20).map(({ id, title }) => ({ id, title }));
    return Response.json({ items }, { headers: { "Cache-Control": "no-store" } });
  } catch (error) { return apiError(error); }
}
