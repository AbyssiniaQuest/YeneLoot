import { createHash } from "node:crypto";
import { invalidateHostedState } from "./repository";
import "server-only";
import { randomUUID } from "node:crypto";
import { z } from "zod";
import { createSeed } from "@/lib/seed";
import type {
  Game,
  ShopItem,
  State,
  Order,
  Refund,
  Platform,
} from "@/lib/types";
import { providerAdapter } from "@/lib/catalog-providers";
import { gameSchema } from "@/lib/validation";
import { getActiveSourcePrice } from "@/lib/pricing";
import { searchGames } from "@/lib/business";
import {
  mutateState,
  readOperationalState,
  readState,
  serviceClient,
  supabaseConfigured,
} from "./repository";
import { parseFortniteShop } from "./fortnite-feed";
import { EgdataGameCatalogProvider } from "./egdata";
export interface CatalogProvider {
  getBatch(
    cursor?: string | null,
  ): Promise<{
    games: Game[];
    nextCursor: string | null;
    oldestModifiedAt?: string | null;
    receivedCount?: number;
    failedProducts?: number;
    filteredProducts?: number;
    sourceTotal?: number;
  }>;
  listGames(): Promise<Game[]>;
  searchGames(query: string): Promise<Game[]>;
  getGame(id: string): Promise<Game | null>;
  getCurrentPrice(id: string): Promise<number | null>;
  getDiscount(id: string): Promise<number>;
  syncGame(id: string): Promise<Game | null>;
  syncCatalog(): Promise<Game[]>;
}
export type GameCatalogProvider = CatalogProvider;
export class MockGameCatalogProvider implements GameCatalogProvider {
  async getBatch(): Promise<{ games: Game[]; nextCursor: string | null }> {
    return { games: createSeed().games, nextCursor: null };
  }
  async listGames() {
    return createSeed().games;
  }
  async searchGames(query: string) {
    return searchGames(await this.listGames(), query);
  }
  async getGame(id: string) {
    return (await this.listGames()).find((g) => g.externalId === id) ?? null;
  }
  async getCurrentPrice(id: string) {
    const g = await this.getGame(id);
    return g ? getActiveSourcePrice(g) : null;
  }
  async getDiscount(id: string) {
    const g = await this.getGame(id);
    return g && g.originalUsdPrice > 0
      ? Math.round((1 - getActiveSourcePrice(g) / g.originalUsdPrice) * 100)
      : 0;
  }
  async syncGame(id: string) {
    return this.getGame(id);
  }
  async syncCatalog() {
    return this.listGames();
  }
}
// Bring a licensed/authorized catalog endpoint implementing this contract. No undocumented scraping dependency.
export class EpicGameCatalogProvider extends MockGameCatalogProvider {
  override async getGame(id: string) {
    const endpoint = process.env.EPIC_PROVIDER_URL;
    if (!endpoint?.startsWith("https://"))
      throw new Error("Configure an authorized HTTPS Epic catalog provider");
    const url = new URL(endpoint);
    url.searchParams.set("id", id);
    const response = await fetch(url, {
      headers: process.env.EPIC_PROVIDER_API_KEY
        ? { Authorization: `Bearer ${process.env.EPIC_PROVIDER_API_KEY}` }
        : {},
      cache: "no-store",
      signal: AbortSignal.timeout(15000),
    });
    if (response.status === 404) return null;
    if (!response.ok) throw new Error("Catalog detail provider unavailable");
    const game = gameSchema.parse(await response.json());
    if (game.externalId !== id)
      throw new Error("Provider returned a different product");
    return game;
  }
  override async getBatch(cursor?: string | null) {
    const endpoint = process.env.EPIC_PROVIDER_URL;
    if (!endpoint || !endpoint.startsWith("https://"))
      throw new Error("Configure an authorized HTTPS Epic catalog provider");
    const url = new URL(endpoint);
    if (cursor) url.searchParams.set("cursor", cursor);
    const response = await fetch(url, {
      headers: process.env.EPIC_PROVIDER_API_KEY
        ? { Authorization: `Bearer ${process.env.EPIC_PROVIDER_API_KEY}` }
        : {},
      signal: AbortSignal.timeout(15000),
      cache: "no-store",
    });
    if (!response.ok)
      throw new Error(`Catalog provider returned ${response.status}`);
    const page = z
      .object({
        games: z.array(gameSchema).max(1000),
        nextCursor: z.string().max(1000).nullable().optional(),
      })
      .parse(await response.json());
    return { games: page.games, nextCursor: page.nextCursor || null };
  }
  override async listGames() {
    const endpoint = process.env.EPIC_PROVIDER_URL;
    if (!endpoint || !endpoint.startsWith("https://"))
      throw new Error("Configure an authorized HTTPS Epic catalog provider");
    const all: Game[] = [];
    let cursor: string | undefined;
    let pages = 0;
    do {
      const url = new URL(endpoint);
      if (cursor) url.searchParams.set("cursor", cursor);
      const response = await fetch(url, {
        headers: process.env.EPIC_PROVIDER_API_KEY
          ? { Authorization: `Bearer ${process.env.EPIC_PROVIDER_API_KEY}` }
          : {},
        signal: AbortSignal.timeout(15000),
        cache: "no-store",
      });
      if (!response.ok)
        throw new Error(`Catalog provider returned ${response.status}`);
      const page = z
        .object({
          games: z.array(gameSchema),
          nextCursor: z.string().nullable().optional(),
        })
        .parse(await response.json());
      all.push(...page.games);
      cursor = page.nextCursor ?? undefined;
      if (++pages > 10000)
        throw new Error("Provider pagination limit exceeded");
    } while (cursor);
    return all;
  }
}
const providerFactories: Record<string, () => CatalogProvider> = {
  epic: () =>
    process.env.EPIC_PROVIDER === "mock"
      ? new MockGameCatalogProvider()
      : process.env.EPIC_PROVIDER === "epic"
        ? new EpicGameCatalogProvider()
        : new EgdataGameCatalogProvider(),
};
export function catalogProvider(provider: Platform): CatalogProvider {
  if (!provider.isEnabled) throw new Error("This catalog provider is disabled");
  const factory = providerFactories[providerAdapter(provider)];
  if (!factory)
    throw new Error(
      "This provider has no live integration. Configure an adapter before syncing or selling source-priced products.",
    );
  return factory();
}
export function applyCatalogSync(
  state: State,
  incoming: Game[],
  adminId: string,
  now = new Date(),
) {
  let created = 0,
    updated = 0,
    changes = 0,
    duplicatesSkipped = 0;
  const timestamp = now.toISOString();
  const seen = new Set<string>();
  for (const source of incoming) {
    const sourceKey = `${source.platformId}:${source.externalId}`;
    if (seen.has(sourceKey)) {
      duplicatesSkipped++;
      continue;
    }
    seen.add(sourceKey);
    const game = state.games.find(
      (g) =>
        g.externalId === source.externalId && g.platformId === source.platformId,
    ) ?? state.games.find(
      (g) =>
        g.platformId === source.platformId &&
        g.slug === source.slug &&
        g.externalId === g.slug,
    );
    if (!game) {
      let slug = source.slug;
      if (state.games.some((existing) => existing.slug === slug)) {
        slug = `${source.slug}-${source.externalId.slice(0, 8).toLowerCase()}`;
        if (state.games.some((existing) => existing.slug === slug)) {
          duplicatesSkipped++;
          continue;
        }
      }
      state.games.push({
        ...source,
        id: randomUUID(),
        slug,
        isApproved: false,
        manualEtbPrice: null,
        lastSyncedAt: timestamp,
        syncStatus: "OK",
      });
      created++;
      continue;
    }
    if (
      game.originalUsdPrice !== source.originalUsdPrice ||
      game.saleUsdPrice !== source.saleUsdPrice
    ) {
      state.priceChanges.push({
        id: randomUUID(),
        gameId: game.id,
        oldOriginalUsd: game.originalUsdPrice,
        newOriginalUsd: source.originalUsdPrice,
        oldSaleUsd: game.saleUsdPrice,
        newSaleUsd: source.saleUsdPrice,
        detectedAt: timestamp,
        reviewStatus:
          game.manualEtbPrice !== null ? "UNREVIEWED" : "AUTO_APPLIED",
        reviewedBy: null,
        reviewedAt: null,
      });
      changes++;
    }
    if (!game.contentLocked)
      Object.assign(game, {
        title: source.title,
        shortDescription: source.shortDescription || game.shortDescription,
        description: source.syncStatus === "EGDATA_LIGHTWEIGHT"
          ? game.description || source.description
          : source.description || game.description,
        publisher: source.publisher || game.publisher,
        developer: source.developer || game.developer,
        releaseDate: source.releaseDate,
        genres: source.genres.length ? source.genres : game.genres,
        tags: source.tags.length ? source.tags : game.tags,
        coverImage: source.coverImage || game.coverImage,
        cardImage: source.cardImage || game.cardImage,
        heroImage: source.heroImage || game.heroImage,
        screenshots: source.screenshots.length
          ? source.screenshots
          : game.screenshots,
        requirements: source.requirements.length
          ? source.requirements
          : game.requirements,
      });
    // Editorial changes, visibility, and manual ETB overrides belong to the store, not the provider.
    Object.assign(game, {
      externalId: source.externalId,
      originalUsdPrice: source.originalUsdPrice,
      saleUsdPrice: source.saleUsdPrice,
      discountPercent: source.discountPercent,
      discountStartsAt: source.discountStartsAt,
      discountEndsAt: source.discountEndsAt,
      isFree: getActiveSourcePrice(source, now) === 0,
      isSupported: source.isSupported,
      lastSourceOriginalUsd: source.originalUsdPrice,
      lastSourceSaleUsd: source.saleUsdPrice,
      lastSyncedAt: timestamp,
      sourceCurrency: source.sourceCurrency || game.sourceCurrency || "USD",
      lastMetadataFetchedAt: source.lastMetadataFetchedAt || timestamp,
      lastPriceCheckedAt: source.lastPriceCheckedAt || timestamp,
      providerModifiedAt: source.providerModifiedAt ?? game.providerModifiedAt,
      syncStatus: "OK",
      updatedAt: timestamp,
    });
    updated++;
  }
  state.auditLogs.push({
    id: randomUUID(),
    adminId,
    action: "catalog-sync",
    entityType: "games",
    entityId: "catalog",
    beforeJson: null,
    afterJson: { created, updated, changes, duplicatesSkipped },
    createdAt: timestamp,
  });
  return { created, updated, changes, duplicatesSkipped };
}
export async function syncCatalog(adminId: string, gameId?: string) {
  const jobId = randomUUID();
  await mutateState((s) =>
    s.syncJobs.push({
      id: jobId,
      startedAt: new Date().toISOString(),
      completedAt: null,
      status: "RUNNING",
      itemsProcessed: 0,
      itemsCreated: 0,
      itemsUpdated: 0,
      priceChangesFound: 0,
      errorCount: 0,
      error: "",
    }),
    { gameIds: [] },
  );
  try {
    const state = gameId && supabaseConfigured()
      ? await readOperationalState()
      : await readState();
    if (gameId && supabaseConfigured()) {
      const row = await serviceClient().from("games").select("data").eq("id", gameId).maybeSingle();
      if (row.error) throw new Error("Game data temporarily unavailable");
      state.games = row.data ? [row.data.data as Game] : [];
    }
    const game = gameId ? state.games.find((g) => g.id === gameId) : null;
    if (gameId && !game) throw new Error("Game not found");
    const configuration = state.platforms.find((p) =>
      game
        ? p.id === game.platformId
        : p.isEnabled && providerAdapter(p) !== "manual",
    );
    if (!configuration) throw new Error("No enabled catalog provider");
    const provider = catalogProvider(configuration);
    const incoming = game
      ? [await provider.syncGame(game.externalId)].filter((g): g is Game =>
          Boolean(g),
        )
      : await provider.syncCatalog();
    if (!incoming.length)
      throw new Error("Provider returned no games. Previous catalog retained.");
    return await mutateState((s) => {
      if (!s.platforms.some((p) => p.id === configuration.id && p.isEnabled))
        throw new Error("Provider disabled during sync");
      const result = applyCatalogSync(
        s,
        incoming.map((g) => ({ ...g, platformId: configuration.id })),
        adminId,
      );
      Object.assign(
        s.syncJobs.find((j) => j.id === jobId)!,
        {
          completedAt: new Date().toISOString(),
          status:
            process.env.EPIC_PROVIDER === "mock"
              ? "MOCK_COMPLETED"
              : "COMPLETED",
          itemsProcessed: incoming.length,
          itemsCreated: result.created,
          itemsUpdated: result.updated,
          priceChangesFound: result.changes,
        },
      );
      return result;
    }, gameId ? { gameIds: [gameId] } : undefined);
  } catch (error) {
    await mutateState((s) =>
      Object.assign(
        s.syncJobs.find((j) => j.id === jobId)!,
        {
          completedAt: new Date().toISOString(),
          status: "FAILED",
          errorCount: 1,
          error: error instanceof Error ? error.message : "Provider failed",
        },
      ),
      { gameIds: [] },
    );
    throw error;
  }
}
export interface FortniteShopProvider {
  getCurrentShop(): Promise<{
    items: ShopItem[];
    updatedAt: string;
    version?: string;
  }>;
  getSections(): Promise<string[]>;
  getItem(id: string): Promise<ShopItem | null>;
  getLastUpdated(): Promise<string>;
}
export class MockFortniteShopProvider implements FortniteShopProvider {
  async getCurrentShop() {
    return {
      items: createSeed().shopItems,
      updatedAt: new Date().toISOString(),
    };
  }
  async getSections() {
    return [
      ...new Set((await this.getCurrentShop()).items.map((i) => i.section)),
    ];
  }
  async getItem(id: string) {
    return (
      (await this.getCurrentShop()).items.find(
        (i) => i.id === id || i.externalId === id,
      ) ?? null
    );
  }
  async getLastUpdated() {
    return (await this.getCurrentShop()).updatedAt;
  }
}
export class LiveFortniteShopProvider extends MockFortniteShopProvider {
  override async getCurrentShop() {
    const response = await fetch("https://fortnite-api.com/v2/shop", {
      headers: process.env.FORTNITE_API_KEY
        ? { Authorization: process.env.FORTNITE_API_KEY }
        : {},
      signal: AbortSignal.timeout(15000),
      cache: "no-store",
    });
    if (!response.ok)
      throw new Error(`Fortnite provider returned ${response.status}`);
    return parseFortniteShop(await response.json());
  }
}
export async function refreshShop(manual = true) {
  const hosted = supabaseConfigured();
  let token: string | null = null;
  if (hosted) {
    const claim = await serviceClient().rpc("claim_shop_refresh", { manual });
    if (claim.error) throw new Error("Shop refresh coordination unavailable");
    token = claim.data;
    if (!token) return;
  }
  try {
    const live = process.env.FORTNITE_PROVIDER !== "mock";
    const shop = await (
      live ? new LiveFortniteShopProvider() : new MockFortniteShopProvider()
    ).getCurrentShop();
    if (!shop.items.length) throw new Error("Empty shop snapshot");
    const reset = new Date();
    reset.setUTCHours(0, 0, 0, 0);
    if (
      live &&
      (!Number.isFinite(Date.parse(shop.updatedAt)) ||
        Date.parse(shop.updatedAt) < reset.getTime())
    )
      throw new Error("Upstream has not published today's shop yet");
    const snapshotId = createHash("sha256")
      .update(shop.updatedAt + JSON.stringify(shop.items))
      .digest("hex");
    const health = {
      status: live ? "LIVE" : "MOCK",
      lastUpdated: shop.updatedAt,
      snapshotId,
      snapshotResetAt: reset.toISOString(),
      lastCheckedAt: new Date().toISOString(),
      error: live ? "" : "Development fixtures; not current shop inventory.",
    };
    const items = [...new Map(shop.items.map((i) => [i.id, i])).values()];
    if (hosted) {
      const result = await serviceClient().rpc("finish_shop_refresh", {
        token,
        items,
        health,
      });
      if (result.error || !result.data)
        throw new Error("Shop snapshot could not be saved");
      invalidateHostedState();
    } else
      await mutateState((state) => {
        state.shopItems = items;
        state.shopHealth = health;
      });
    return shop;
  } catch (error) {
    const health = {
      status: "OFFLINE",
      lastCheckedAt: new Date().toISOString(),
      error:
        "Shop update delayed. Showing the last saved shop; availability will be confirmed with your order.",
    };
    if (hosted) {
      const result = await serviceClient().rpc("finish_shop_refresh", {
        token,
        items: null,
        health,
      });
      if (result.error)
        console.error(
          "Shop refresh failure could not be recorded",
          result.error.code,
        );
      invalidateHostedState();
    } else
      await mutateState((state) => {
        state.shopHealth = { ...state.shopHealth, ...health };
      });
    console.error(
      "Daily shop refresh failed",
      error instanceof Error ? error.message : "Unknown provider failure",
    );
    throw error;
  }
}
export interface PaymentProvider {
  createPayment(order: Order): Promise<{ status: string }>;
  verifyPayment(order: Order): Promise<{ status: string }>;
  refundPayment(refund: Refund): Promise<{ status: string }>;
}
let shopRefresh: Promise<unknown> | null = null;
// Called by the scheduler only. Page views and checkout never contact this provider.
export async function ensureShopFresh() {
  if (process.env.FORTNITE_PROVIDER === "mock") return;
  if (!shopRefresh)
    shopRefresh = refreshShop(false)
      .catch(() => undefined)
      .finally(() => {
        shopRefresh = null;
      });
  await shopRefresh;
}
export class ManualPaymentProvider implements PaymentProvider {
  async createPayment() {
    return { status: "PENDING_MANUAL_PAYMENT" };
  }
  async verifyPayment() {
    return { status: "ADMIN_VERIFICATION_REQUIRED" };
  }
  async refundPayment() {
    return { status: "MANUAL_TRANSFER_REQUIRED" };
  }
}
