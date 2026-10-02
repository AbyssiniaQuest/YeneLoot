import "server-only";
import type { Game, Platform } from "@/lib/types";
import { providerAdapter } from "@/lib/catalog-providers";
import { enrichGame } from "./game-content";
import { readStorefrontState } from "./catalog";
import { serviceClient, supabaseConfigured } from "./repository";

// Optional content enrichment belongs to adapters, never storefront components.
const detailLoaders: Record<string, (game: Game, ttl?: number) => Promise<void | undefined>> = {
  epic: enrichGame,
};
export async function enrichCatalogGame(game: Game, provider: Platform) {
  if (!provider.isEnabled) return;
  await detailLoaders[providerAdapter(provider)]?.(game, provider.detailTtlSeconds);
}

// Enrich stored requirements/media in small Railway worker batches, never on a page load.
export async function enrichStoredCatalogBatch() {
  if (!supabaseConfigured() || process.env.EPIC_PROVIDER === "mock") return;
  const state = await readStorefrontState();
  const providers = state.platforms.filter((provider) =>
    provider.isEnabled && detailLoaders[providerAdapter(provider)],
  );
  if (!providers.length) return;
  const candidates = await serviceClient()
    .from("catalog_index")
    .select("id,provider_id")
    .in("provider_id", providers.map((provider) => provider.id))
    .is("metadata->>contentSyncedAt", null)
    .or("metadata->>contentLocked.is.null,metadata->>contentLocked.eq.false")
    .order("featured", { ascending: false })
    .order("id")
    .limit(3);
  if (candidates.error || !candidates.data?.length) return;
  const rows = await serviceClient().from("games").select("data")
    .in("id", candidates.data.map((candidate) => candidate.id));
  if (rows.error) return;
  for (const row of rows.data ?? []) {
    const game = row.data as Game;
    const provider = providers.find((item) => item.id === game.platformId);
    if (provider) await enrichCatalogGame(game, provider);
  }
}
