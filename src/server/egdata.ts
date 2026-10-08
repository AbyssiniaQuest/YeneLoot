import { z } from "zod";
import type { Game } from "@/lib/types";
import { createSeed } from "@/lib/seed";
import type { GameCatalogProvider } from "./providers";
import { getActiveSourcePrice } from "@/lib/pricing";
const offerSchema = z.object({
  id: z.string(),
  namespace: z.string(),
  title: z.string(),
  description: z.string().nullish(),
  longDescription: z.string().nullish(),
  offerType: z.string().optional(),
  releaseDate: z.string().nullish(),
  effectiveDate: z.string().nullish(),
  expiryDate: z.string().nullish(),
  lastModifiedDate: z.string().nullish(),
  prePurchase: z.boolean().nullish(),
  isCodeRedemptionOnly: z.boolean().optional(),
  developerDisplayName: z.string().nullish(),
  publisherDisplayName: z.string().nullish(),
  productSlug: z.string().nullish(),
  urlSlug: z.string().nullish(),
  offerMappings: z
    .array(z.object({ pageSlug: z.string(), pageType: z.string().optional() }))
    .nullish(),
  keyImages: z
    .array(z.object({ type: z.string(), url: z.string() }))
    .default([]),
  seller: z.object({ name: z.string() }).nullish(),
  tags: z.array(z.object({ name: z.string().optional() })).default([]),
  price: z
    .object({
      price: z.object({
        currencyCode: z.string(),
        originalPrice: z.number(),
        discountPrice: z.number(),
      }),
      updatedAt: z.string().optional(),
      appliedRules: z
        .array(z.object({ endDate: z.string().nullish() }))
        .optional(),
    })
    .nullish(),
});
export type EgdataOffer = z.infer<typeof offerSchema>;
const genres = new Set([
  "Action",
  "Adventure",
  "RPG",
  "Strategy",
  "Sports",
  "Racing",
  "Simulation",
  "Puzzle",
  "Shooter",
  "Horror",
  "Indie",
  "Platformer",
  "Roguelike",
  "Stealth",
  "Casual",
  "Open World",
  "Survival",
  "Fighting",
]);
export function cleanDescription(text: string) {
  return text
    .replace(/<!--[\s\S]*?-->/g, "")
    .replace(/<[^>]+>/g, "")
    .replace(/^#{1,6}\s*/gm, "")
    .replace(/!\[[^\]]*\]\([^)]*\)/g, "")
    .replace(/\[([^\]]+)\]\([^)]*\)/g, "$1")
    .replace(/\*\*/g, "")
    .replace(/&amp;/g, "&")
    .replace(/&nbsp;/g, " ")
    .replace(/\n{3,}/g, "\n\n")
    .trim();
}
const gameTemplate = createSeed().games[0];
export function mapEgdataOffer(raw: EgdataOffer, lightweight = false): Game | null {
  const source = raw.price?.price;
  if (
    !source ||
    source.currencyCode !== "USD" ||
    !raw.title
  )
    return null;
  const mapping = raw.offerMappings?.find(
      (m) => m.pageType === "productHome",
    )?.pageSlug,
    slug = (
      mapping ||
      raw.productSlug?.split("/")[0] ||
      raw.urlSlug ||
      `${raw.title}-${raw.id.slice(0, 6)}`
    )
      .toLowerCase()
      .replace(/[^a-z0-9-]+/g, "-")
      .replace(/^-|-$/g, "");
  if (!slug) return null;
  const original = source.originalPrice / 100,
    sale = source.discountPrice / 100,
    tags = raw.tags.map((t) => t.name).filter((n): n is string => Boolean(n));
  const images = raw.keyImages.filter((i) => i.url.startsWith("https://"));
  const cover =
    images.find((i) =>
      /OfferImageTall|DieselGameBoxTall|DieselStoreFrontTall/.test(i.type),
    )?.url ??
    images.find((i) => i.type === "Thumbnail")?.url ??
    images[0]?.url ??
    "";
  const screenshots = images
    .filter((i) => /featuredMedia|Screenshot/i.test(i.type))
    .map((i) => i.url)
    .slice(0, 12);
  const hero =
    screenshots[0] ??
    images.find(
      (i) =>
        /OfferImageWide|DieselStoreFrontWide|DieselGameBox/.test(i.type) &&
        !i.type.includes("Tall"),
    )?.url ??
    cover;
  const template = gameTemplate,
    at = new Date().toISOString(),
    summary = cleanDescription(raw.description ?? "").slice(0, 300);
  return {
    ...template,
    id: `epic-${raw.id}`,
    externalId: raw.id,
    slug,
    title: raw.title,
    aliases: [],
    shortDescription: summary,
    description:
      lightweight ? summary : (
        cleanDescription(raw.longDescription ?? "") ||
        cleanDescription(raw.description ?? "")
      ).slice(0, 12000),
    publisher: raw.publisherDisplayName || raw.seller?.name || "",
    developer: raw.developerDisplayName || raw.seller?.name || "",
    releaseDate: raw.releaseDate ?? raw.effectiveDate ?? at,
    genres: tags.filter((t) => genres.has(t)),
    tags,
    keywords: [],
    coverImage: cover,
    cardImage: images.find((i) => i.type === "Thumbnail")?.url ?? cover,
    heroImage: hero,
    screenshots: lightweight ? [] : screenshots,
    sourceUrl: `https://store.epicgames.com/en-US/p/${slug}`,
    originalUsdPrice: original,
    saleUsdPrice: sale < original ? sale : null,
    discountPercent: original > 0 ? Math.round((1 - sale / original) * 100) : 0,
    discountStartsAt: null,
    discountEndsAt:
      raw.price?.appliedRules?.find((r) => r.endDate)?.endDate ?? null,
    isFree: sale === 0,
    isVisible: true,
    isApproved: false,
    isFeatured: false,
    featuredOrder: 1000,
    isTopSeller: false,
    isSupported:
      !raw.isCodeRedemptionOnly &&
      !raw.prePurchase &&
      (!raw.expiryDate || Date.parse(raw.expiryDate) > Date.now()) &&
      (!raw.releaseDate || Date.parse(raw.releaseDate) <= Date.now()) &&
      (!raw.effectiveDate || Date.parse(raw.effectiveDate) <= Date.now()),
    isBlocked: false,
    manualEtbPrice: null,
    manualPriceUpdatedAt: null,
    manualPriceReason: "",
    lastSourceOriginalUsd: original,
    lastSourceSaleUsd: sale < original ? sale : null,
    lastSyncedAt: at,
    sourceCurrency: source.currencyCode,
    lastMetadataFetchedAt: at,
    lastPriceCheckedAt: raw.price?.updatedAt ?? at,
    providerModifiedAt: raw.lastModifiedDate ?? null,
    syncStatus: lightweight ? "EGDATA_LIGHTWEIGHT" : "EGDATA",
    fulfillmentMode: null,
    fulfillmentInstructions: "",
    requirements: [],
    createdAt: at,
    updatedAt: at,
  };
}
const pause = (ms: number) => new Promise((resolve) => setTimeout(resolve, ms));
let lastSearchRequestAt = 0;
async function getJson(url: string, body?: unknown, batch = false) {
  if (batch) {
    const wait = Math.max(0, 750 - (Date.now() - lastSearchRequestAt));
    if (wait) await pause(wait);
    lastSearchRequestAt = Date.now();
  }
  for (let attempt = 0; attempt < (batch ? 3 : 1); attempt++) {
    let response: Response;
    try {
      response = await fetch(url, {
        method: body ? "POST" : "GET",
        headers: body ? { "Content-Type": "application/json" } : {},
        body: body ? JSON.stringify(body) : undefined,
        signal: AbortSignal.timeout(batch ? 10000 : 20000),
        cache: "no-store",
      });
    } catch {
      if (!batch || attempt === 2) throw new Error("EGData catalog provider timed out");
      await pause(1000 * 2 ** attempt);
      continue;
    }
    if (response.ok) return response.json();
    if (batch && (response.status === 429 || response.status >= 500) && attempt < 2) {
      const retryAfter = Number(response.headers.get("retry-after"));
      await pause(Number.isFinite(retryAfter) && retryAfter > 0
        ? Math.min(retryAfter * 1000, 5000)
        : 1000 * 2 ** attempt);
      continue;
    }
    throw new Error(`EGData catalog provider returned ${response.status}`);
  }
  throw new Error("EGData catalog provider unavailable");
}
export class EgdataGameCatalogProvider implements GameCatalogProvider {
  async getBatch(cursor?: string | null) {
    const page = cursor ? Number(cursor) : 1;
    if (!Number.isInteger(page) || page < 1 || page > 10000)
      throw new Error("Invalid catalog cursor");
    const result = await this.getPage(page);
    const dates = result.offers.map((offer) => offer.lastModifiedDate);
    const mapped = result.offers.map((offer) => mapEgdataOffer(offer, true));
    if (!result.receivedCount && page * 100 < result.total)
      throw new Error("EGData returned an empty page before its reported catalog end");
    return {
      games: mapped.filter((g): g is Game => g !== null),
      nextCursor: page * 100 < result.total ? String(page + 1) : null,
      receivedCount: result.receivedCount,
      failedProducts: result.failedProducts,
      filteredProducts: mapped.filter((game) => game === null).length,
      sourceTotal: result.total,
      oldestModifiedAt:
        dates.length > 0 && dates.every((date) => date && !Number.isNaN(Date.parse(date)))
          ? dates.at(-1)!
          : null,
    };
  }
  async getPage(page = 1, title?: string) {
    const raw = await getJson(
      "https://api.egdata.app/search/v2/search?country=ET&locale=en-US",
      {
        offerType: "BASE_GAME",
        isCodeRedemptionOnly: false,
        sortBy: "lastModifiedDate",
        sortDir: "desc",
        limit: 100,
        page,
        ...(title ? { title } : {}),
      },
      true,
    );
    const envelope = z.object({
      total: z.number().int().nonnegative(),
      offers: z.array(z.unknown()).max(100),
    }).parse(raw);
    const parsed = envelope.offers.map((offer) => offerSchema.safeParse(offer));
    return {
      total: envelope.total,
      offers: parsed.filter((offer) => offer.success).map((offer) => offer.data),
      receivedCount: envelope.offers.length,
      failedProducts: parsed.filter((offer) => !offer.success).length,
    };
  }
  async listGames() {
    return (await this.getPage()).offers
      .map((offer) => mapEgdataOffer(offer))
      .filter((g): g is Game => g !== null);
  }
  async searchGames(query: string) {
    return (await this.getPage(1, query)).offers
      .map((offer) => mapEgdataOffer(offer))
      .filter((g): g is Game => g !== null);
  }
  async getGame(id: string) {
    const raw = offerSchema.parse(
      await getJson(
        `https://api.egdata.app/offers/${encodeURIComponent(id)}?country=ET`,
      ),
    );
    const price = await getJson(
      `https://api.egdata.app/offers/${encodeURIComponent(id)}/price?country=ET`,
    );
    return mapEgdataOffer({ ...raw, price });
  }
  async getCurrentPrice(id: string) {
    const game = await this.getGame(id);
    return game ? getActiveSourcePrice(game) : null;
  }
  async getDiscount(id: string) {
    const game = await this.getGame(id);
    return game?.discountPercent ?? 0;
  }
  async syncGame(id: string) {
    return this.getGame(id);
  }
  async syncCatalog() {
    const first = await this.getPage(),
      offers = [...first.offers];
    for (let page = 2; page <= Math.ceil(first.total / 100); page++) {
      const result = await this.getPage(page);
      offers.push(...result.offers);
    }
    const games = offers
      .map((offer) => mapEgdataOffer(offer))
      .filter((g): g is Game => g !== null);
    return [...new Map(games.map((g) => [g.slug, g])).values()];
  }
}
