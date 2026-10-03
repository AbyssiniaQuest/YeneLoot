import "server-only";
import type { Game, State } from "@/lib/types";
import {
  DISCOVERY_MORE_TITLES,
  DISCOVERY_RANKED_TITLES,
  selectDiscoverySections,
  type DiscoverySections,
} from "@/lib/discovery";
import { publicRead } from "./public-cache";
import { serviceClient, supabaseConfigured } from "./repository";

async function ranked(
  key: string,
  titles: readonly string[],
  ttl: number,
): Promise<DiscoverySections> {
  return publicRead(key, async () => {
    const { data, error } = await serviceClient().rpc("discovery_ranked_products", {
      ranked_titles: [...titles],
    });
    if (error) throw new Error("Discovery catalog temporarily unavailable");
    return {
      hero: (data.hero || []) as Game[],
      deals: (data.deals || []) as Game[],
      favorites: (data.favorites || []) as Game[],
    };
  }, ttl);
}

export async function discoveryProducts(state: State): Promise<DiscoverySections> {
  if (!supabaseConfigured()) return selectDiscoverySections(state);
  return ranked("discovery:ranked-v1", DISCOVERY_RANKED_TITLES, 60000);
}

// The deeper bench of popular games for the home page's long shelves.
export async function moreDiscoveryProducts(state: State): Promise<DiscoverySections> {
  if (!supabaseConfigured())
    return selectDiscoverySections(state, DISCOVERY_MORE_TITLES);
  return ranked("discovery:more-v1", DISCOVERY_MORE_TITLES, 60000);
}
