import type { OrderGamingIdentity, EpicFriendshipRequest } from "./epic-types";
import Fuse from "fuse.js";
import type {
  ContactMethod,
  Game,
  Order,
  Settings,
  ShopExclusion,
  ShopItem,
  State,
} from "./types";
import { calculateGameEtbPrice, getActiveSourcePrice } from "./pricing";
export const isPublicGame = (
  game: Game,
  settings: Settings,
  now = new Date(),
) =>
  getActiveSourcePrice(game, now) > 0 &&
  game.isVisible &&
  game.isSupported &&
  !game.isBlocked &&
  (settings.catalogMode === "ALL_IMPORTED" || game.isApproved);
export const isPublicShopItem = (item: ShopItem, exclusions: ShopExclusion[]) =>
  item.isGiftable &&
  !exclusions.some(
    (e) =>
      e.isActive &&
      ((e.externalItemId && e.externalItemId === item.externalId) ||
        (e.category && e.category === item.category) ||
        (e.section && e.section === item.section)),
  );
export const normalizeSearch = (v: string) =>
  v
    .toLowerCase()
    .normalize("NFKD")
    .replace(/[\p{P}\p{M}]/gu, " ")
    .replace(/\s+/g, " ")
    .trim();
export function searchGames(games: Game[], query: string) {
  if (!query.trim()) return games;
  const index = games.map((g) => ({
    ...g,
    searchTitle: normalizeSearch(g.title),
    searchAliases: g.aliases.map(normalizeSearch),
    searchTags: [...g.tags, ...g.keywords].map(normalizeSearch),
  }));
  return new Fuse(index, {
    threshold: 0.42,
    ignoreLocation: true,
    keys: [
      { name: "searchTitle", weight: 0.5 },
      { name: "searchAliases", weight: 0.3 },
      { name: "searchTags", weight: 0.15 },
      { name: "publisher", weight: 0.05 },
    ],
  })
    .search(normalizeSearch(query))
    .map((x) => x.item);
}
export function queryCatalog(state: State, params: URLSearchParams) {
  let games = searchGames(
    state.games.filter(
      (g) =>
        isPublicGame(g, state.settings) &&
        state.platforms.some((p) => p.id === g.platformId && p.isEnabled),
    ),
    params.get("q") ?? "",
  );
  games = games.filter(
    (g) =>
      (!params.get("genre") || g.genres.includes(params.get("genre")!)) &&
      (!params.get("publisher") || g.publisher === params.get("publisher")) &&
      (!params.get("platform") || g.platformId === params.get("platform")) &&
      (params.get("discount") !== "true" ||
        getActiveSourcePrice(g) < g.originalUsdPrice),
  );
  const priced = games
    .map((g) => ({
      ...g,
      price: calculateGameEtbPrice(g, state.pricingRules, state.settings),
      sourcePrice: getActiveSourcePrice(g),
    }))
    .filter(
      (g) =>
        (!params.get("min") || g.price.final >= Number(params.get("min"))) &&
        (!params.get("max") || g.price.final <= Number(params.get("max"))),
    );
  const sort = params.get("sort");
  if (!sort && params.get("q")) {
    const page = Math.max(1, Math.floor(Number(params.get("page"))) || 1),
      limit = 12;
    return {
      items: priced.slice((page - 1) * limit, page * limit),
      total: priced.length,
      page,
      pages: Math.ceil(priced.length / limit),
    };
  }
  priced.sort((a, b) =>
    sort === "price-asc"
      ? a.price.final - b.price.final
      : sort === "price-desc"
        ? b.price.final - a.price.final
        : sort === "newest"
          ? b.releaseDate.localeCompare(a.releaseDate)
          : sort === "alphabetical"
            ? a.title.localeCompare(b.title)
            : sort === "discount"
              ? 1 -
                b.sourcePrice / b.originalUsdPrice -
                (1 - a.sourcePrice / a.originalUsdPrice)
              : Number(b.isFeatured) - Number(a.isFeatured) ||
                a.featuredOrder - b.featuredOrder,
  );
  const page = Math.max(1, Number(params.get("page")) || 1),
    limit = 12;
  return {
    items: priced.slice((page - 1) * limit, page * limit),
    total: priced.length,
    page,
    pages: Math.ceil(priced.length / limit),
  };
}
export const calculateEstimatedEligibility = (sentAt: string, hours = 48) =>
  new Date(new Date(sentAt).getTime() + hours * 3600000).toISOString();
export function friendshipLabel(
  eligibleAt: string | null,
  verifiedAt: string | null,
  now = new Date(),
) {
  if (verifiedAt) return "Friendship manually verified";
  if (!eligibleAt) return "Not applicable";
  const ms = Date.parse(eligibleAt) - now.getTime();
  if (ms <= 0)
    return "Waiting period estimated complete — Admin verification required.";
  return `${Math.floor(ms / 3600000)}h ${Math.floor((ms % 3600000) / 60000)}m remaining`;
}
export function buildCommunicationMessage(
  order: Pick<
    Order,
    | "orderNumber"
    | "productTitleSnapshot"
    | "epicUsername"
    | "etbTotal"
    | "friendRequestSentAt"
  >,
  storeName = "YeneLoot",
  identities: OrderGamingIdentity[] = [],
  friendship: EpicFriendshipRequest | null = null,
) {
  const names = identities.length
    ? identities
        .map(
          (i) =>
            (i.customPlatformName || i.platformNameSnapshot) +
            ": " +
            i.username,
        )
        .join("\n")
    : "Epic Username: " + order.epicUsername;
  return (
    "Hello " +
    storeName +
    ",\n\nI want to continue my order.\nOrder: " +
    order.orderNumber +
    "\nProduct: " +
    order.productTitleSnapshot +
    "\n" +
    names +
    "\nAssigned YeneLoot Epic Account: " +
    (friendship?.sellerDisplayNameSnapshot ?? "Awaiting assignment") +
    "\nFriend Request Sent: " +
    (friendship?.sentAt ?? order.friendRequestSentAt ?? "Not recorded") +
    "\nTotal: " +
    order.etbTotal.toLocaleString("en-US") +
    " ETB"
  );
}

export function communicationUrl(contact: ContactMethod, message: string) {
  const encoded = encodeURIComponent(message);
  if (contact.type === "TELEGRAM")
    return `https://t.me/${contact.value.replace(/^@/, "")}?text=${encoded}`;
  if (contact.type === "WHATSAPP")
    return `https://wa.me/${contact.value.replace(/\D/g, "")}?text=${encoded}`;
  if (contact.type === "EMAIL")
    return `mailto:${contact.value}?subject=YeneLoot%20order&body=${encoded}`;
  if (contact.type === "PHONE")
    return `tel:${contact.value.replace(/[^+\d]/g, "")}`;
  return contact.url;
}
export function calculateAnalytics(
  state: Pick<State, "orders" | "refunds">,
  from = "0000",
  to = "9999",
  timezone = "Africa/Addis_Ababa",
) {
  const day = (v: string) =>
    new Intl.DateTimeFormat("en-CA", {
      timeZone: timezone,
      year: "numeric",
      month: "2-digit",
      day: "2-digit",
    }).format(new Date(v));
  const orders = state.orders.filter(
    (o) => day(o.createdAt) >= from && day(o.createdAt) <= to,
  );
  const paid = orders.filter(
    (o) => o.paymentStatus === "VERIFIED" || o.paymentStatus === "REFUNDED",
  );
  const refunds = state.refunds.filter(
    (r) =>
      r.status === "COMPLETED" &&
      r.completedAt &&
      day(r.completedAt) >= from &&
      day(r.completedAt) <= to,
  );
  const revenue = paid.reduce((sum, o) => sum + o.etbTotal, 0),
    refundAmount = refunds.reduce((sum, r) => sum + r.amountEtb, 0);
  const byType = Object.fromEntries(
    ["GAME", "FORTNITE_GIFT", "VBUCKS_SERVICE"].map((type) => [
      type,
      paid
        .filter((o) => o.orderType === type)
        .reduce((s, o) => s + o.etbTotal, 0),
    ]),
  );
  const dates = [...new Set(orders.map((o) => day(o.createdAt)))].sort();
  const byDay = dates.map((date) => ({
    date,
    orders: orders.filter((o) => day(o.createdAt) === date).length,
    revenue: paid
      .filter((o) => day(o.createdAt) === date)
      .reduce((s, o) => s + o.etbTotal, 0),
  }));
  const group = (key: "productTitleSnapshot" | "paymentMethodId") =>
    Object.entries(
      paid.reduce<Record<string, { count: number; revenue: number }>>(
        (acc, o) => {
          const k = o[key] ?? "Unspecified";
          acc[k] ??= { count: 0, revenue: 0 };
          acc[k].count++;
          acc[k].revenue += o.etbTotal;
          return acc;
        },
        {},
      ),
    ).sort((a, b) => b[1].revenue - a[1].revenue);
  return {
    revenue,
    netRevenue: revenue - refundAmount,
    orderCount: orders.length,
    averageOrderValue: paid.length ? revenue / paid.length : 0,
    completed: orders.filter((o) => o.status === "COMPLETED").length,
    cancelled: orders.filter((o) => o.status === "CANCELLED").length,
    refundAmount,
    refundRate: orders.length
      ? (new Set(refunds.map((r) => r.orderId)).size / orders.length) * 100
      : 0,
    byType,
    byDay,
    topProducts: group("productTitleSnapshot"),
    paymentMethods: group("paymentMethodId"),
    estimatedProfit:
      paid.length && paid.every((o) => o.sourceCostEtbSnapshot !== null)
        ? revenue -
          refundAmount -
          paid.reduce((s, o) => s + (o.sourceCostEtbSnapshot ?? 0), 0)
        : null,
  };
}
