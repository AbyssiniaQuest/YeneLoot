import type { Order, OrderType, State } from "./types";
import { isCustomerVisibleBot } from "./epic-accounts";

/**
 * Gift scheduling: when can a Fortnite Item Shop item actually be gifted to a
 * customer, and is that before it leaves the shop?
 *
 * Epic's rules this models (all per sender account, "bot"):
 *  - the customer must have been friends with the bot for 48 hours;
 *  - a bot may send 5 gifts in any rolling 24 hours.
 *
 * Everything here is pure (no I/O) and works from the saved store state plus
 * an optional snapshot of the customer's live friendship with each bot.
 * A bot's slot is only held by an order once its payment is VERIFIED, so an
 * unpaid order never takes a slot away from someone who has paid.
 */

export const GIFT_DAILY_LIMIT = 5;
export const GIFT_WINDOW_MS = 24 * 3_600_000;
export const EPIC_MIN_FRIENDSHIP_HOURS = 48;
/** Safety margin: payment checks and a manual delivery need time before the item leaves. */
export const DELIVERY_BUFFER_MS = 2 * 3_600_000;
/** A gift the site recorded and the same gift seen in Epic's history are one gift. */
const SAME_GIFT_MS = 3 * 3_600_000;
const CLOSED_STATUSES = [
  "COMPLETED",
  "CANCELLED",
  "FAILED",
  "REFUNDED",
  "REFUND_REQUIRED",
  "REFUND_PROCESSING",
];

/** Epic never allows gifting before 48h, whatever the store setting says. */
export const giftWaitHours = (settings?: { friendshipWaitHours?: number }) =>
  Math.max(EPIC_MIN_FRIENDSHIP_HOURS, settings?.friendshipWaitHours ?? 0);

/** What the customer's friendship with one bot means for timing. */
export type GiftFriendFact = {
  botId: string;
  /** Hours until Epic allows this bot to gift the customer; 0 = already allowed; null = could not be checked. */
  hoursUntilEligible: number | null;
};

export type ItemAvailability = {
  /** The item is in the latest saved Item Shop. */
  present: boolean;
  /** When it leaves the shop (from the feed's outDate); null when the feed did not say. */
  leavesAtMs: number | null;
  /** Missing from the shop, not giftable, or its leave time has passed. */
  gone: boolean;
};

export function itemAvailability(
  state: Pick<State, "shopItems">,
  productId: string,
  now = new Date(),
): ItemAvailability {
  const item = (state.shopItems ?? []).find((i) => i.id === productId);
  if (!item) return { present: false, leavesAtMs: null, gone: true };
  const parsed = item.outDate ? Date.parse(item.outDate) : NaN;
  const leavesAtMs = Number.isFinite(parsed) ? parsed : null;
  return {
    present: true,
    leavesAtMs,
    gone:
      item.isGiftable === false ||
      (leavesAtMs !== null && leavesAtMs <= now.getTime()),
  };
}

/**
 * When the sale price currently in force ends (ms), or null if the game is at
 * full price or the sale has no end date. Mirrors getActiveSourcePrice.
 */
export function activeSaleEndsAtMs(
  game:
    | {
        originalUsdPrice: number;
        saleUsdPrice: number | null;
        discountStartsAt: string | null;
        discountEndsAt: string | null;
      }
    | undefined,
  now = new Date(),
) {
  if (!game || game.saleUsdPrice === null || !game.discountEndsAt) return null;
  const start = game.discountStartsAt
      ? Date.parse(game.discountStartsAt)
      : -Infinity,
    end = Date.parse(game.discountEndsAt),
    nowMs = now.getTime();
  return game.saleUsdPrice <= game.originalUsdPrice &&
    Number.isFinite(end) &&
    nowMs >= start &&
    nowMs < end
    ? end
    : null;
}

/** When payment became VERIFIED: the earliest PAID entry in the order history. */
export function paidAtMs(state: Pick<State, "orderHistory">, order: Order) {
  const times = (state.orderHistory ?? [])
    .filter((h) => h.orderId === order.id && h.newStatus === "PAID")
    .map((h) => Date.parse(h.createdAt))
    .filter(Number.isFinite)
    .sort((a, b) => a - b);
  const fallback = Date.parse(order.updatedAt);
  return times[0] ?? (Number.isFinite(fallback) ? fallback : 0);
}

function fits(sorted: number[], at: number, limit: number) {
  const all = [...sorted, at].sort((a, b) => a - b);
  // Adding a gift at `at` only changes the windows that end at or after it.
  for (const g of all) {
    if (g < at) continue;
    const inWindow = all.filter((x) => x > g - GIFT_WINDOW_MS && x <= g).length;
    if (inWindow > limit) return false;
  }
  return true;
}

/**
 * The earliest moment (not before `from`) a bot can send one more gift without
 * ever having more than `limit` gifts inside any rolling 24 hours.
 */
export function earliestGiftTime(
  times: number[],
  from: number,
  limit = GIFT_DAILY_LIMIT,
) {
  const sorted = [...times].sort((a, b) => a - b);
  const candidates = [
    from,
    ...sorted.map((t) => t + GIFT_WINDOW_MS).filter((t) => t > from),
  ].sort((a, b) => a - b);
  for (const c of candidates) if (fits(sorted, c, limit)) return c;
  return candidates[candidates.length - 1];
}

/** Gifts the bot really sent in the last 24h: Epic's own history plus what this site recorded. */
export function realGiftTimes(state: State, botId: string, nowMs: number) {
  const inWindow = (t: number) =>
    Number.isFinite(t) && t <= nowMs && nowMs - t < GIFT_WINDOW_MS;
  const account = (state.sellerAccounts ?? []).find((a) => a.id === botId);
  const epic: number[] = Array.isArray(account?.activeGifts)
    ? account.activeGifts.map((g) => g.giftedAtMs).filter(inWindow)
    : [];
  // Older syncs (and manual edits) saved only counts. If the counts say more
  // gifts were sent than the saved history lists, treat the difference as sent
  // at sync time, so a stale count wears off after 24h instead of lingering.
  const synced = Date.parse(account?.giftingSyncedAt ?? ""),
    countedUsed = Math.max(
      typeof account?.usedSlots === "number" ? account.usedSlots : 0,
      typeof account?.availableSlots === "number"
        ? GIFT_DAILY_LIMIT - account.availableSlots
        : 0,
    ),
    at = Number.isFinite(synced) ? synced : nowMs;
  if (countedUsed > epic.length && inWindow(at))
    for (let i = epic.length; i < Math.min(GIFT_DAILY_LIMIT, countedUsed); i++)
      epic.push(at);
  const site = (state.giftFulfillments ?? [])
    .filter((g) => g.sellerAccountId === botId)
    .filter((g) => {
      const order = (state.orders ?? []).find((o) => o.id === g.orderId);
      return !order || order.orderType === "FORTNITE_GIFT";
    })
    .map((g) => Date.parse(g.giftedAt))
    .filter(inWindow);
  const result = [...epic],
    pool = [...epic];
  for (const t of site) {
    const i = pool.findIndex((e) => Math.abs(e - t) <= SAME_GIFT_MS);
    if (i >= 0) pool.splice(i, 1);
    else result.push(t);
  }
  return result;
}

const botOf = (state: State, order: Order) =>
  order.sellerAccountId ??
  (state.orderRequirements ?? []).find((r) => r.orderId === order.id)
    ?.suggestedSellerAccountId ??
  null;

export const isActiveGiftOrder = (o: Order) =>
  o.orderType === "FORTNITE_GIFT" &&
  !CLOSED_STATUSES.includes(o.status) &&
  o.fulfillmentStatus !== "DELIVERED";

/**
 * Slots held by paid, undelivered orders, in the order they were paid. Each is
 * placed at the earliest time its customer is eligible AND the bot has room, so
 * the plan is the same every time it is recomputed.
 */
export function reservedGifts(
  state: State,
  botId: string,
  nowMs: number,
  excludeOrderId?: string,
) {
  const real = realGiftTimes(state, botId, nowMs);
  const reserved = (state.orders ?? [])
    .filter(
      (o) =>
        isActiveGiftOrder(o) &&
        o.paymentStatus === "VERIFIED" &&
        o.id !== excludeOrderId &&
        botOf(state, o) === botId,
    )
    .sort(
      (a, b) =>
        paidAtMs(state, a) - paidAtMs(state, b) || a.id.localeCompare(b.id),
    );
  const times = [...real];
  const placed: Array<{ orderId: string; atMs: number }> = [];
  for (const o of reserved) {
    const friendship = (state.friendshipRequests ?? []).find(
      (r) =>
        r.orderId === o.id &&
        r.sellerEpicAccountId === botId &&
        r.status !== "REPLACED",
    );
    const readyAt =
      friendship?.status === "VERIFIED"
        ? 0
        : friendship?.estimatedEligibleAt
          ? Date.parse(friendship.estimatedEligibleAt)
          : Date.parse(o.deliverableAt ?? "");
    const from = Math.max(nowMs, Number.isFinite(readyAt) ? readyAt : 0);
    const atMs = earliestGiftTime(times, from);
    times.push(atMs);
    placed.push({ orderId: o.id, atMs });
  }
  return { real, placed, all: times };
}

/** True when the bot can send a gift right now. */
export const botHasSlotNow = (state: State, botId: string, nowMs: number) =>
  earliestGiftTime(reservedGifts(state, botId, nowMs).all, nowMs) <= nowMs;

export type GiftVerdict =
  | "IMMEDIATE"
  | "SCHEDULED"
  | "TOO_LATE"
  | "UNKNOWN"
  | "NO_BOT";

export type GiftPlan = {
  verdict: GiftVerdict;
  reason: "OK" | "ITEM_GONE" | "NO_BOT" | "TIME";
  botId: string | null;
  /** Earliest moment the item can be gifted to this customer. */
  deliverableAtMs: number | null;
  /** When the item (or the offer it was priced on) ends. */
  leavesAtMs: number | null;
  /** The customer's friendship with the chosen bot was actually checked. */
  friendshipKnown: boolean;
};

/** Bots a new gift may be assigned to: visible, accepting orders, and serving the region. */
export function giftBots(state: State, region?: string | null) {
  return (state.sellerAccounts ?? [])
    .filter(isCustomerVisibleBot)
    .filter(
      (a) =>
        !a.region ||
        a.region.toUpperCase() === "GLOBAL" ||
        !region ||
        a.region.toUpperCase() === region.toUpperCase(),
    )
    .sort(
      (a, b) =>
        b.priority - a.priority ||
        Number(b.isPrimary) - Number(a.isPrimary) ||
        a.id.localeCompare(b.id),
    );
}

/**
 * Works out the earliest delivery for one gift and whether it beats the item's
 * leave time.
 *
 * `facts` is the customer's live friendship with each bot (`null` when Epic
 * could not be asked). Unknown friendship is planned as "already eligible" - the
 * best case - so a TOO_LATE answer is always certain, while a feasible answer
 * stays UNKNOWN until friendship is known.
 */
export function planGiftDelivery(input: {
  state: State;
  now?: Date;
  /** Shop item id, for Item Shop gifts. */
  productId?: string;
  /** Explicit end of the offer (a game's sale end); overrides the shop's outDate. */
  leavesAtMs?: number | null;
  facts: GiftFriendFact[] | null;
  region?: string | null;
  waitHours?: number;
  /** Plan as if the customer were already eligible (page-level best case). */
  bestCase?: boolean;
  /** Gifts already planned in the same request (a multi-item cart). */
  extraPlanned?: Array<{ botId: string; atMs: number }>;
  /** Keep this existing order's own reservation out of the plan. */
  excludeOrderId?: string;
  /** Restrict to specific bots (an existing order's assigned bot). */
  botIds?: string[];
  type?: OrderType;
}): GiftPlan {
  const { state, facts } = input,
    now = input.now ?? new Date(),
    nowMs = now.getTime(),
    waitHours = input.waitHours ?? giftWaitHours(state.settings);
  const useLedger = (input.type ?? "FORTNITE_GIFT") === "FORTNITE_GIFT";
  const availability =
    input.productId && useLedger
      ? itemAvailability(state, input.productId, now)
      : null;
  const leavesAtMs =
    input.leavesAtMs !== undefined
      ? input.leavesAtMs
      : (availability?.leavesAtMs ?? null);
  const base = { botId: null, deliverableAtMs: null, leavesAtMs };
  if (availability?.gone)
    return {
      ...base,
      verdict: "TOO_LATE",
      reason: "ITEM_GONE",
      friendshipKnown: true,
    };
  const bots = input.botIds
    ? (state.sellerAccounts ?? []).filter((a) => input.botIds!.includes(a.id))
    : giftBots(state, input.region);
  if (!bots.length)
    return {
      ...base,
      verdict: "NO_BOT",
      reason: "NO_BOT",
      friendshipKnown: false,
    };
  let best: { botId: string; at: number; known: boolean } | null = null;
  for (const bot of bots) {
    const fact = facts?.find((f) => f.botId === bot.id);
    const known =
      !input.bestCase && facts !== null && fact?.hoursUntilEligible !== null;
    const hours = input.bestCase
      ? 0
      : facts === null
        ? 0
        : !fact
          ? waitHours // not friends with this bot yet: a new friendship takes the full wait
          : (fact.hoursUntilEligible ?? 0);
    // Only Item Shop gifts use a bot's 5-per-day Fortnite allowance.
    const times = [
      ...(useLedger
        ? reservedGifts(state, bot.id, nowMs, input.excludeOrderId).all
        : []),
      ...(input.extraPlanned ?? [])
        .filter((e) => e.botId === bot.id)
        .map((e) => e.atMs),
    ];
    const at = earliestGiftTime(times, nowMs + hours * 3_600_000);
    if (!best || at < best.at || (at === best.at && known && !best.known))
      best = { botId: bot.id, at, known };
  }
  const chosen = best!;
  const common = {
    botId: chosen.botId,
    deliverableAtMs: chosen.at,
    leavesAtMs,
    friendshipKnown: input.bestCase ? true : chosen.known,
  };
  if (leavesAtMs !== null && chosen.at + DELIVERY_BUFFER_MS > leavesAtMs)
    return { ...common, verdict: "TOO_LATE", reason: "TIME" };
  if (!common.friendshipKnown)
    return { ...common, verdict: "UNKNOWN", reason: "OK" };
  return {
    ...common,
    verdict: chosen.at <= nowMs + 60_000 ? "IMMEDIATE" : "SCHEDULED",
    reason: "OK",
  };
}

export function formatEat(ms: number, timezone = "Africa/Addis_Ababa") {
  return `${new Intl.DateTimeFormat("en-US", {
    timeZone: timezone,
    month: "short",
    day: "numeric",
    hour: "numeric",
    minute: "2-digit",
    hour12: true,
  }).format(new Date(ms))} EAT`;
}

/**
 * The sentence a customer sees for a plan. Never mentions bot capacity or ids.
 * `kind` says what ends: an Item Shop item leaving the shop, or a game's sale.
 */
export function giftPlanMessage(
  plan: GiftPlan,
  options: {
    timezone?: string;
    waitHours?: number;
    kind?: "ITEM" | "GAME_SALE";
  } = {},
) {
  const tz = options.timezone,
    wait = options.waitHours ?? EPIC_MIN_FRIENDSHIP_HOURS,
    sale = options.kind === "GAME_SALE",
    leaves =
      plan.leavesAtMs !== null ? formatEat(plan.leavesAtMs, tz) : null,
    when =
      plan.deliverableAtMs !== null ? formatEat(plan.deliverableAtMs, tz) : null,
    ends = sale
      ? `This sale price ends on ${leaves}.`
      : `This item leaves the Item Shop on ${leaves}.`;
  switch (plan.verdict) {
    case "TOO_LATE":
      if (plan.reason === "ITEM_GONE")
        return "This item has already left the Item Shop, so we can no longer gift it.";
      return sale
        ? `We can't deliver this game before its sale ends on ${leaves}: the earliest we could gift it to you is ${when}, and Epic requires ${wait} hours of friendship before gifting.`
        : `We can't deliver this item in time. It leaves the Item Shop on ${leaves}, and the earliest we could gift it to you is ${when}. Epic requires ${wait} hours of friendship before gifting.`;
    case "NO_BOT":
      return "Our gifting accounts are offline right now. Please check back shortly.";
    case "IMMEDIATE":
      return `You are eligible now. We can deliver as soon as your payment is verified.${leaves ? ` ${ends}` : ""}`;
    case "SCHEDULED":
      return `Earliest delivery: ${when}.${leaves ? ` ${ends.replace(/\.$/, "")}, so we can deliver in time.` : ""}`;
    default:
      return leaves
        ? `${ends} We could not check your friendship just now; gifting needs ${wait} hours of friendship, so add our account well before then.`
        : "";
  }
}

export type GiftOrderHealth =
  | { state: "NOT_APPLICABLE" }
  | { state: "OK"; deliverableAtMs: number | null; leavesAtMs: number | null }
  | {
      state: "ITEM_LEFT" | "TOO_LATE";
      deliverableAtMs: number | null;
      leavesAtMs: number | null;
    };

/**
 * Can an existing, still-open Item Shop order still be delivered before its
 * item leaves? Paid orders are judged by the slot the ledger gives them; unpaid
 * ones by the estimate saved when they were placed.
 */
export function giftOrderHealth(
  state: State,
  order: Order,
  now = new Date(),
): GiftOrderHealth {
  if (!isActiveGiftOrder(order)) return { state: "NOT_APPLICABLE" };
  const nowMs = now.getTime(),
    availability = itemAvailability(state, order.productId, now),
    saved = Date.parse(order.itemLeavesAt ?? ""),
    leavesAtMs =
      availability.leavesAtMs ?? (Number.isFinite(saved) ? saved : null);
  if (availability.gone)
    return { state: "ITEM_LEFT", deliverableAtMs: null, leavesAtMs };
  const botId = botOf(state, order);
  let deliverableAtMs: number | null = null;
  if (order.paymentStatus === "VERIFIED" && botId)
    deliverableAtMs =
      reservedGifts(state, botId, nowMs).placed.find(
        (p) => p.orderId === order.id,
      )?.atMs ?? null;
  else {
    const estimate = Date.parse(order.deliverableAt ?? "");
    deliverableAtMs = Number.isFinite(estimate)
      ? Math.max(estimate, nowMs)
      : null;
  }
  if (
    leavesAtMs !== null &&
    deliverableAtMs !== null &&
    deliverableAtMs + DELIVERY_BUFFER_MS > leavesAtMs
  )
    return { state: "TOO_LATE", deliverableAtMs, leavesAtMs };
  return { state: "OK", deliverableAtMs, leavesAtMs };
}

/**
 * Called before a payment session opens: an unpaid gift order must still be
 * deliverable before its offer ends. Throws a customer-facing error otherwise,
 * and refreshes the saved delivery estimate when it passes.
 */
export function assertGiftDeliverable(
  state: State,
  order: Order,
  options: { facts?: GiftFriendFact[] | null; now?: Date } = {},
) {
  if (order.paymentStatus === "VERIFIED") return;
  const now = options.now ?? new Date(),
    nowMs = now.getTime(),
    waitHours = giftWaitHours(state.settings),
    refuse = (message: string): never => {
      throw new Error(
        `${message} No payment has been taken, so please cancel this order.`,
      );
    };
  if (order.orderType === "FORTNITE_GIFT") {
    const plan = planGiftDelivery({
      state,
      now,
      productId: order.productId,
      facts: options.facts ?? null,
      region: order.customerRegion,
      waitHours,
      excludeOrderId: order.id,
      botIds: order.sellerAccountId ? [order.sellerAccountId] : undefined,
    });
    if (plan.verdict === "TOO_LATE")
      refuse(giftPlanMessage(plan, { timezone: state.settings.timezone, waitHours }));
    if (plan.deliverableAtMs !== null)
      order.deliverableAt = new Date(plan.deliverableAtMs).toISOString();
    if (plan.leavesAtMs !== null && !order.itemLeavesAt)
      order.itemLeavesAt = new Date(plan.leavesAtMs).toISOString();
    return;
  }
  const leaves = Date.parse(order.itemLeavesAt ?? "");
  if (order.orderType === "GAME" && Number.isFinite(leaves)) {
    const estimate = Date.parse(order.deliverableAt ?? ""),
      at = Math.max(Number.isFinite(estimate) ? estimate : 0, nowMs);
    if (at + DELIVERY_BUFFER_MS > leaves)
      refuse(
        "The sale price on this game ends before we can deliver it, so we can't take payment at this price.",
      );
  }
}
