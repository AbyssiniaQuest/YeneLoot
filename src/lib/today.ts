import type { Order, State } from "./types";
import type { PaymentVerification } from "./portal-types";
import { orderStage, ORDER_STAGES, type OrderStage } from "./order-stage";

/**
 * The order in which an admin should work: money first, then deliveries, then
 * anything that went wrong, then answers/assignments. "Waiting" and "done"
 * orders need nobody, so they are never part of the Today list.
 */
export const TODAY_STAGES = ["payment", "ready", "problem", "review"] as const;
export type TodayStage = (typeof TODAY_STAGES)[number];

export function stageTitle(stage: OrderStage): string {
  return ORDER_STAGES.find((x) => x.id === stage)?.title ?? stage;
}

const CLOSED = ["VERIFIED", "REJECTED"];

/** The newest payment record on this order that still needs a decision. */
export function openVerificationFor(
  s: State,
  order: Order,
): PaymentVerification | undefined {
  return s.paymentVerifications
    .filter(
      (v) =>
        (v.orderId === order.id || v.orderIds?.includes(order.id)) &&
        !CLOSED.includes(v.status),
    )
    .sort((a, b) => b.createdAt.localeCompare(a.createdAt))[0];
}

/** Where to send the admin to act on an order: its chat when it has one. */
export function orderActionHref(s: State, order: Order): string {
  const chat = s.conversations.find((c) => c.orderId === order.id);
  return chat ? `/admin/chats/${chat.id}` : `/admin/orders/${order.id}`;
}

export type TodayItem = {
  order: Order;
  stage: TodayStage;
  href: string;
  customerKey: string;
  customerName: string;
  /** Set only on the first order that uses a payment record, so a cart is approved once. */
  verification: PaymentVerification | null;
  sharedPaymentWith: string | null;
};
export type TodayGroup = {
  customerKey: string;
  customerName: string;
  items: TodayItem[];
};
export type TodaySection = {
  stage: TodayStage;
  title: string;
  hint: string;
  count: number;
  groups: TodayGroup[];
};

function customerLabel(s: State, o: Order): { key: string; name: string } {
  const profile = o.customerId
    ? s.customerProfiles.find((p) => p.id === o.customerId)
    : undefined;
  if (profile) return { key: `c:${profile.id}`, name: profile.username };
  // Guests have no account: keep each order on its own, labelled by Epic name.
  return { key: `o:${o.id}`, name: o.epicUsername || o.orderNumber };
}

/**
 * Every order that needs a person, split into the four Today sections and
 * grouped by customer inside each (oldest first), so one customer's open
 * orders sit together.
 */
export function todaySections(s: State, now = new Date()): TodaySection[] {
  const seenVerification = new Map<string, string>();
  const staged = s.orders
    .map((order) => ({ order, stage: orderStage(s, order, now) }))
    .filter(
      (x): x is { order: Order; stage: TodayStage } =>
        (TODAY_STAGES as readonly string[]).includes(x.stage),
    )
    .sort((a, b) => a.order.createdAt.localeCompare(b.order.createdAt));
  return TODAY_STAGES.map((stage) => {
    const def = ORDER_STAGES.find((x) => x.id === stage)!;
    const groups: TodayGroup[] = [];
    let count = 0;
    for (const { order, stage: st } of staged) {
      if (st !== stage) continue;
      count++;
      const who = customerLabel(s, order);
      const found = stage === "payment" ? openVerificationFor(s, order) : undefined;
      let verification: PaymentVerification | null = null;
      let sharedPaymentWith: string | null = null;
      if (found) {
        const first = seenVerification.get(found.id);
        if (first) sharedPaymentWith = first;
        else {
          seenVerification.set(found.id, order.orderNumber);
          verification = found;
        }
      }
      let group = groups.find((g) => g.customerKey === who.key);
      if (!group) {
        group = { customerKey: who.key, customerName: who.name, items: [] };
        groups.push(group);
      }
      group.items.push({
        order,
        stage,
        href: orderActionHref(s, order),
        customerKey: who.key,
        customerName: who.name,
        verification,
        sharedPaymentWith,
      });
    }
    return { stage, title: def.title, hint: def.hint, count, groups };
  });
}

/** How many orders need someone today (the number shown on the Overview). */
export function todayCount(s: State, now = new Date()): number {
  return todaySections(s, now).reduce((n, x) => n + x.count, 0);
}

/**
 * The next order to open after this one, following the same priority as the
 * Today list. Returns null when nothing else needs action.
 */
export function nextOrderNeedingAction(
  s: State,
  currentOrderId: string | null | undefined,
  now = new Date(),
): { orderId: string; orderNumber: string; stage: TodayStage; href: string } | null {
  for (const section of todaySections(s, now))
    for (const group of section.groups)
      for (const item of group.items)
        if (item.order.id !== currentOrderId)
          return {
            orderId: item.order.id,
            orderNumber: item.order.orderNumber,
            stage: item.stage,
            href: item.href,
          };
  return null;
}

export type CustomerOpenOrder = {
  orderId: string;
  orderNumber: string;
  productTitle: string;
  stage: OrderStage;
  stageTitle: string;
  href: string;
  needsAction: boolean;
};

/** The same customer's other open orders, so staff can answer them in one go. */
export function customerOpenOrders(
  s: State,
  order: Order,
  now = new Date(),
): CustomerOpenOrder[] {
  if (!order.customerId) return [];
  return s.orders
    .filter((o) => o.customerId === order.customerId && o.id !== order.id)
    .map((o) => ({ o, stage: orderStage(s, o, now) }))
    .filter((x) => x.stage !== "done")
    .sort((a, b) => a.o.createdAt.localeCompare(b.o.createdAt))
    .slice(0, 8)
    .map(({ o, stage }) => ({
      orderId: o.id,
      orderNumber: o.orderNumber,
      productTitle: o.productTitleSnapshot,
      stage,
      stageTitle: stageTitle(stage),
      href: orderActionHref(s, o),
      needsAction: (TODAY_STAGES as readonly string[]).includes(stage),
    }));
}
