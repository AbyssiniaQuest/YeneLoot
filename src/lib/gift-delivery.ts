import type { Order, OrderType, State } from "./types";
import type { PublicGiftDelivery } from "./friendship-check";
import {
  formatEat,
  giftOrderHealth,
  giftPlanMessage,
  giftWaitHours,
  planGiftDelivery,
  type GiftFriendFact,
  type GiftPlan,
} from "./gift-schedule";

const iso = (ms: number | null) =>
  ms === null ? null : new Date(ms).toISOString();

/** A plan reduced to what a browser may see: times and a sentence only. */
export function publicDelivery(
  plan: GiftPlan,
  state: Pick<State, "settings">,
  kind: "ITEM" | "GAME_SALE" = "ITEM",
): PublicGiftDelivery {
  return {
    verdict: plan.verdict,
    reason: plan.reason,
    deliverableAt: iso(plan.deliverableAtMs),
    leavesAt: iso(plan.leavesAtMs),
    message: giftPlanMessage(plan, {
      timezone: state.settings.timezone,
      waitHours: giftWaitHours(state.settings),
      kind,
    }),
  };
}

/** Can this Item Shop item reach a customer with this live friendship before it leaves? */
export function giftDeliveryFor(input: {
  state: State;
  productId: string;
  facts: GiftFriendFact[] | null;
  region?: string | null;
  now?: Date;
}): PublicGiftDelivery {
  return publicDelivery(
    planGiftDelivery({
      state: input.state,
      now: input.now,
      productId: input.productId,
      facts: input.facts,
      region: input.region,
    }),
    input.state,
  );
}

/**
 * What the checkout page can say before the shopper has typed anything:
 *  - `bestCase`: someone already eligible (can the item be delivered at all?);
 *  - `newFriend`: someone who adds our account now (is there time for the wait?).
 */
export function giftWindowFor(input: {
  state: State;
  /** Shop item id (Item Shop gifts). */
  productId?: string;
  /** A game's sale end, when the offer is time-limited (games). */
  leavesAtMs?: number | null;
  type?: OrderType;
  region?: string | null;
  now?: Date;
}) {
  const base = {
      state: input.state,
      now: input.now,
      productId: input.productId,
      leavesAtMs: input.leavesAtMs,
      type: input.type,
      region: input.region,
    },
    kind = input.type === "GAME" ? ("GAME_SALE" as const) : ("ITEM" as const);
  return {
    bestCase: publicDelivery(
      planGiftDelivery({ ...base, facts: [], bestCase: true }),
      input.state,
      kind,
    ),
    newFriend: publicDelivery(
      planGiftDelivery({ ...base, facts: [] }),
      input.state,
      kind,
    ),
  };
}

export type GiftOrderNotice = {
  level: "ok" | "blocked";
  message: string;
  deliverableAt: string | null;
  leavesAt: string | null;
};

/**
 * The delivery sentence for an existing Item Shop order, judged from saved data
 * only (no Epic call): when it can be delivered, or why it can't be.
 */
export function giftOrderNotice(
  state: State,
  order: Order,
  now = new Date(),
  audience: "customer" | "admin" = "customer",
): GiftOrderNotice | null {
  const health = giftOrderHealth(state, order, now);
  if (health.state === "NOT_APPLICABLE") return null;
  const tz = state.settings.timezone,
    leaves = health.leavesAtMs !== null ? formatEat(health.leavesAtMs, tz) : null,
    paid = order.paymentStatus === "VERIFIED",
    outcome = paid
      ? "Our team will contact you about a refund."
      : "No payment has been taken, so please cancel this order.",
    times = {
      deliverableAt: iso(health.deliverableAtMs),
      leavesAt: iso(health.leavesAtMs),
    };
  const when =
    health.deliverableAtMs !== null
      ? formatEat(health.deliverableAtMs, tz)
      : null;
  if (health.state === "ITEM_LEFT")
    return {
      level: "blocked",
      message:
        audience === "admin"
          ? "⚠️ This item is no longer in the Fortnite Item Shop. Verify it is still giftable before fulfillment; if it is not, mark the order Failed (Product unavailable) to start the refund."
          : `This item has left the Item Shop, so we can no longer gift it. ${outcome}`,
      ...times,
    };
  if (health.state === "TOO_LATE")
    return {
      level: "blocked",
      message:
        audience === "admin"
          ? `⚠️ Delivery is planned for ${when}, which is too close to or after the moment the item leaves the Item Shop (${leaves}). Deliver sooner if the customer is already eligible; otherwise refund.`
          : `We can't deliver this item before it leaves the Item Shop on ${leaves}. ${outcome}`,
      ...times,
    };
  if (!when && !leaves) return null;
  return {
    level: "ok",
    message: `${when ? `Estimated delivery by ${when}.` : ""}${leaves ? ` This item leaves the Item Shop on ${leaves}.` : ""}`.trim(),
    ...times,
  };
}

const STALE_SYNC_MS = 24 * 3_600_000;

/**
 * Things an admin should know before gifting an Item Shop order from its
 * assigned bot: the V-Bucks to pay for the item must be there, and the bot's
 * balance and gift history should be recent.
 */
export function giftAdminWarnings(
  state: State,
  order: Order,
  now = new Date(),
): string[] {
  if (order.orderType !== "FORTNITE_GIFT" || !order.sellerAccountId) return [];
  const bot = state.sellerAccounts.find((a) => a.id === order.sellerAccountId);
  if (!bot) return [];
  const warnings: string[] = [],
    nowMs = now.getTime(),
    price = order.sourceVbucksSnapshot,
    age = (iso?: string | null) => {
      const t = Date.parse(iso ?? "");
      return Number.isFinite(t) ? nowMs - t : Infinity;
    };
  if (
    typeof bot.vbucksBalance === "number" &&
    price !== null &&
    bot.vbucksBalance < price
  )
    warnings.push(
      `${bot.displayName} has ${bot.vbucksBalance.toLocaleString()} V-Bucks but this item costs ${price.toLocaleString()}. Top up the account before gifting.`,
    );
  if (age(bot.vbucksSyncedAt) > STALE_SYNC_MS)
    warnings.push(
      `${bot.displayName}'s V-Bucks balance has not been synced in over 24 hours. Press Sync on the Epic accounts page.`,
    );
  if (age(bot.giftingSyncedAt) > STALE_SYNC_MS)
    warnings.push(
      `${bot.displayName}'s gift history has not been synced in over 24 hours, so its daily gift count may be out of date.`,
    );
  return warnings;
}
