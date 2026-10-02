import "server-only";
import type { Game, State } from "@/lib/types";
import { DISCOVERY_RANKED_TITLES, selectDiscoverySections, type DiscoverySections } from "@/lib/discovery";
import { publicRead } from "./public-cache";
import { serviceClient, supabaseConfigured } from "./repository";

export async function discoveryProducts(state: State): Promise<DiscoverySections> {
  if (!supabaseConfigured()) return selectDiscoverySections(state);
  return publicRead("discovery:ranked-v1", async () => {
    const { data, error } = await serviceClient().rpc("discovery_ranked_products", {
      ranked_titles: [...DISCOVERY_RANKED_TITLES],
    });
    if (error) throw new Error("Discovery catalog temporarily unavailable");
    return {
      hero: (data.hero || []) as Game[],
      deals: (data.deals || []) as Game[],
      favorites: (data.favorites || []) as Game[],
    };
  }, 15000);
}
