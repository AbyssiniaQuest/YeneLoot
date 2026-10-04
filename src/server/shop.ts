import "server-only";
import type { ShopItem, State } from "@/lib/types";
import { isPublicShopItem } from "@/lib/business";
import { calculateFortniteEtbPrice } from "@/lib/pricing";
import { readStorefrontState } from "./catalog";
import { serviceClient, supabaseConfigured } from "./repository";
import { publicRead } from "./public-cache";
export type ShopPage = {
  items: (ShopItem & { etbPrice: number })[];
  total: number;
  categories: string[];
  snapshotId: string;
};
export async function browseShop(
  input: URLSearchParams,
  state?: State,
): Promise<ShopPage> {
  const s = state ?? (await readStorefrontState());
  // Only these three inputs exist; anything else in the query string is ignored
  // and the values are clamped, so the cache key space stays small.
  const rawPage = (input.get("page") ?? "").trim();
  const params = {
    q: (input.get("q") ?? "").trim().slice(0, 100),
    category: (input.get("category") ?? "").trim().slice(0, 60) || "All",
    page: /^\d{1,6}$/.test(rawPage)
      ? Math.max(1, Math.min(1000, Number(rawPage)))
      : 1,
  };
  let result: Omit<ShopPage, "items"> & { items: ShopItem[] };
  if (!supabaseConfigured()) {
    const all = s.shopItems.filter((i) => isPublicShopItem(i, s.exclusions));
    const filtered = all
      .filter(
        (i) =>
          (params.category === "All" || i.category === params.category) &&
          i.name.toLowerCase().includes(params.q.toLowerCase()),
      )
      .sort(
        (a, b) =>
          a.category.localeCompare(b.category) ||
          a.name.localeCompare(b.name) ||
          a.id.localeCompare(b.id),
      );
    result = {
      items: filtered.slice((params.page - 1) * 24, params.page * 24),
      total: filtered.length,
      categories: [...new Set(all.map((i) => i.category))],
      snapshotId: s.shopHealth.snapshotId ?? s.shopHealth.lastUpdated,
    };
  } else
    result = await publicRead("shop:" + JSON.stringify(params), async () => {
      const { data, error } = await serviceClient().rpc("query_shop", {
        params,
      });
      if (error) throw new Error("Saved shop temporarily unavailable");
      return data;
    });
  return {
    ...result,
    items: result.items.map((item) => ({
      ...item,
      etbPrice: calculateFortniteEtbPrice(item.vbucksAmount, s.settings),
    })),
  };
}
