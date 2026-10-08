import { describe, expect, it } from "vitest";
import { createSeed } from "../src/lib/seed";
import { upgradeWorkflowState } from "../src/lib/workflow-defaults";
import {
  assertOrderReadyForFulfillment,
  completeOrderDelivery,
  createOrder,
  updateOrder,
} from "../src/lib/orders";
import {
  DELIVERY_BUFFER_MS,
  assertGiftDeliverable,
  earliestGiftTime,
  giftOrderHealth,
  giftPlanMessage,
  itemAvailability,
  planGiftDelivery,
  type GiftFriendFact,
} from "../src/lib/gift-schedule";
import { giftOrderNotice, giftWindowFor } from "../src/lib/gift-delivery";
import { orderQueue } from "../src/lib/manual-workflow";
import { ITEM_LEFT_NOTE, addAdminNote } from "../src/lib/epic-workflow";
import {
  attachOrder,
  beginPaymentSession,
  cancelPaymentSession,
  submitPayment,
} from "../src/lib/portal-workflow";
import { staleBotIds } from "../src/lib/bot-sync";
import type { State } from "../src/lib/types";
import type { CustomerProfile } from "../src/lib/portal-types";

const H = 3_600_000;
const NOW = new Date("2026-10-04T12:00:00.000Z");
const ITEM = "v2:/mock-shop-1";

/** The seed with its three ET gifting accounts and one shop item that leaves `leavesInH` from NOW. */
function shop(leavesInH?: number, at = NOW): State {
  const s = upgradeWorkflowState(createSeed());
  const item = s.shopItems.find((i) => i.id === ITEM)!;
  if (leavesInH !== undefined)
    item.outDate = new Date(at.getTime() + leavesInH * H).toISOString();
  return s;
}
const eligible = (botId: string, hours = 0): GiftFriendFact => ({
  botId,
  hoursUntilEligible: hours,
});
const checkout = () => ({
  orderType: "FORTNITE_GIFT" as const,
  productId: ITEM,
  epicUsername: "Gift.Receiver",
  telegramUsername: "",
  customerRegion: "ET",
  acceptedPolicy: true,
  identityConfirmed: true,
  giftConfirmed: true,
  idempotencyKey: crypto.randomUUID(),
});
const order = (
  s: State,
  facts: GiftFriendFact[] | null,
  at = NOW,
  token = "token",
) => createOrder(s, checkout(), token, at, undefined, { facts, planned: [] });

describe("item availability", () => {
  it("knows when an item is gone, giftable or on its way out", () => {
    const s = shop(10);
    expect(itemAvailability(s, ITEM, NOW)).toMatchObject({
      present: true,
      gone: false,
      leavesAtMs: NOW.getTime() + 10 * H,
    });
    expect(itemAvailability(s, "v2:/missing", NOW).gone).toBe(true);
    s.shopItems.find((i) => i.id === ITEM)!.outDate = new Date(
      NOW.getTime() - H,
    ).toISOString();
    expect(itemAvailability(s, ITEM, NOW).gone).toBe(true);
    const t = shop();
    t.shopItems.find((i) => i.id === ITEM)!.isGiftable = false;
    expect(itemAvailability(t, ITEM, NOW).gone).toBe(true);
  });
  it("an item with no known leave date is not treated as leaving", () => {
    expect(itemAvailability(shop(), ITEM, NOW)).toMatchObject({
      gone: false,
      leavesAtMs: null,
    });
  });
});

describe("rolling 24 hour gift allowance", () => {
  it("opens the next slot 24h after the oldest of five gifts", () => {
    const now = NOW.getTime();
    const times = [1, 2, 3, 4, 5].map((h) => now - h * H);
    expect(earliestGiftTime(times, now)).toBe(now - 5 * H + 24 * H);
    expect(earliestGiftTime(times.slice(1), now)).toBe(now);
  });
});

describe("planning a gift delivery", () => {
  const plan = (s: State, facts: GiftFriendFact[] | null, extra = {}) =>
    planGiftDelivery({ state: s, now: NOW, productId: ITEM, facts, ...extra });

  it("delivers at once to a customer who is already eligible", () => {
    const p = plan(shop(72), [eligible("seller-1")]);
    expect(p).toMatchObject({
      verdict: "IMMEDIATE",
      botId: "seller-1",
      friendshipKnown: true,
    });
  });
  it("waits out the remaining friendship hours", () => {
    const p = plan(shop(72), [eligible("seller-1", 10)]);
    expect(p.verdict).toBe("SCHEDULED");
    expect(p.deliverableAtMs).toBe(NOW.getTime() + 10 * H);
  });
  it("a brand-new friend needs the full 48 hours", () => {
    const p = plan(shop(72), []);
    expect(p.verdict).toBe("SCHEDULED");
    expect(p.deliverableAtMs).toBe(NOW.getTime() + 48 * H);
  });
  it("refuses an item that leaves before a new friendship can mature", () => {
    expect(plan(shop(49), []).verdict).toBe("TOO_LATE");
    // exactly 48h of friendship plus the 2h delivery buffer still fits in 51h
    expect(plan(shop(48 + DELIVERY_BUFFER_MS / H + 1), []).verdict).toBe(
      "SCHEDULED",
    );
  });
  it("an already-eligible friend can still get an item that leaves soon", () => {
    expect(plan(shop(5), [eligible("seller-1")]).verdict).toBe("IMMEDIATE");
  });
  it("never claims a refusal it is not sure of: unknown friendship is planned as the best case", () => {
    const feasible = plan(shop(72), null);
    expect(feasible.verdict).toBe("UNKNOWN");
    expect(feasible.friendshipKnown).toBe(false);
    expect(plan(shop(1), null).verdict).toBe("TOO_LATE");
  });
  it("an item that already left is refused outright", () => {
    const s = shop(-1);
    expect(plan(s, [eligible("seller-1")])).toMatchObject({
      verdict: "TOO_LATE",
      reason: "ITEM_GONE",
    });
  });
  it("reports offline gifting accounts", () => {
    const s = shop(72);
    for (const a of s.sellerAccounts) a.acceptNewOrders = false;
    expect(plan(s, []).verdict).toBe("NO_BOT");
  });
  it("prefers the account the customer is already friends with", () => {
    const p = plan(shop(72), [eligible("seller-2"), eligible("seller-3", 20)]);
    expect(p.botId).toBe("seller-2");
  });
  it("waits for a slot when a bot has sent five gifts in the last 24 hours", () => {
    const s = shop(72);
    s.sellerAccounts.find((a) => a.id === "seller-1")!.activeGifts = [1, 2, 3, 4, 5].map(
      (h) => ({
        giftedAtMs: NOW.getTime() - h * H,
        resetsAtMs: NOW.getTime() - h * H + 24 * H,
        resetsAtFormatted: "",
      }),
    );
    const p = plan(s, [eligible("seller-1")], { botIds: ["seller-1"] });
    expect(p.deliverableAtMs).toBe(NOW.getTime() + 19 * H);
    expect(p.verdict).toBe("SCHEDULED");
  });
  it("only paid, undelivered orders hold a slot", () => {
    const s = shop(240);
    const make = (paid: boolean) => {
      const o = order(s, [eligible("seller-1")], NOW, crypto.randomUUID());
      o.sellerAccountId = "seller-1";
      if (paid) {
        o.paymentStatus = "VERIFIED";
        o.status = "PAID";
      }
      return o;
    };
    for (let i = 0; i < 5; i++) make(false);
    expect(
      plan(s, [eligible("seller-1")], { botIds: ["seller-1"] }).verdict,
    ).toBe("IMMEDIATE");
    for (let i = 0; i < 5; i++) make(true);
    const full = plan(s, [eligible("seller-1")], { botIds: ["seller-1"] });
    expect(full.deliverableAtMs).toBe(NOW.getTime() + 24 * H);
  });
  it("describes a plan without mentioning accounts or slots", () => {
    const text = [
      plan(shop(72), [eligible("seller-1")]),
      plan(shop(72), [eligible("seller-1", 10)]),
      plan(shop(49), []),
      plan(shop(72), null),
    ]
      .map((p) => giftPlanMessage(p, { timezone: "Africa/Addis_Ababa" }))
      .join(" ");
    expect(text).toContain("EAT");
    expect(text).not.toMatch(/\bslots?\b/i);
    expect(text).not.toMatch(/seller-/);
  });
  it("words a game sale differently from an Item Shop departure", () => {
    const p = planGiftDelivery({
      state: shop(),
      now: NOW,
      type: "GAME",
      leavesAtMs: NOW.getTime() + 10 * H,
      facts: [],
    });
    expect(p.verdict).toBe("TOO_LATE");
    expect(giftPlanMessage(p, { kind: "GAME_SALE" })).toMatch(/sale ends/);
    expect(giftPlanMessage(p, { kind: "GAME_SALE" })).not.toMatch(/Item Shop/);
  });
});

describe("what the checkout page knows before anything is typed", () => {
  it("separates 'already eligible' from 'new friend'", () => {
    const w = giftWindowFor({ state: shop(30), productId: ITEM, now: NOW });
    expect(w.bestCase.verdict).toBe("IMMEDIATE");
    expect(w.newFriend.verdict).toBe("TOO_LATE");
    expect(w.bestCase.leavesAt).toBe(new Date(NOW.getTime() + 30 * H).toISOString());
  });
  it("blocks the page for an item that is gone", () => {
    const w = giftWindowFor({ state: shop(-1), productId: ITEM, now: NOW });
    expect(w.bestCase).toMatchObject({ verdict: "TOO_LATE", reason: "ITEM_GONE" });
  });
  it("covers a game sale", () => {
    const w = giftWindowFor({
      state: shop(),
      type: "GAME",
      leavesAtMs: NOW.getTime() + 60 * H,
      now: NOW,
    });
    expect(w.newFriend.verdict).toBe("SCHEDULED");
    expect(w.newFriend.message).toMatch(/sale/);
  });
});

describe("creating a gift order", () => {
  it("refuses an item that cannot be delivered in time", () => {
    const s = shop(20),
      before = s.orders.length;
    expect(() => order(s, [])).toThrow(/can't deliver this item in time/);
    expect(s.orders).toHaveLength(before);
  });
  it("refuses an item that has left the shop", () => {
    expect(() => order(shop(-3), [eligible("seller-1")])).toThrow(/left the Item Shop/);
  });
  it("saves when the customer is eligible and records when it can be delivered", () => {
    const s = shop(20);
    const o = order(s, [eligible("seller-3")]);
    expect(o.itemLeavesAt).toBe(new Date(NOW.getTime() + 20 * H).toISOString());
    expect(o.deliverableAt).toBe(NOW.toISOString());
  });
  it("picks the account the customer is already friends with", () => {
    const s = shop(100);
    const o = order(s, [eligible("seller-3", 5), eligible("seller-1", 40)]);
    const req = s.orderRequirements.find((r) => r.orderId === o.id)!;
    expect(req.suggestedSellerAccountId).toBe("seller-3");
  });
  it("still saves when Epic could not be asked and the item is not about to leave", () => {
    const s = shop(100);
    const o = order(s, null);
    expect(o.status).toBe("WAITING_FOR_CUSTOMER");
  });
  it("saves unassigned when no gifting account is online", () => {
    const s = shop(100);
    for (const a of s.sellerAccounts) a.acceptNewOrders = false;
    const o = order(s, []);
    expect(
      s.orderRequirements.find((r) => r.orderId === o.id)?.suggestedSellerAccountId,
    ).toBeNull();
  });
});

describe("order health and the payment guards", () => {
  function owned(leavesInH: number) {
    const real = new Date();
    const s = shop(leavesInH, real);
    const p: CustomerProfile = {
      id: crypto.randomUUID(),
      authUserId: crypto.randomUUID(),
      username: "gift_buyer",
      displayName: "",
      telegramUsername: "",
      phone: "",
      avatarUrl: "",
      googleConnected: false,
      usernamePending: false,
      sessionVersion: 1,
      gamingAccounts: [],
      createdAt: real.toISOString(),
      updatedAt: real.toISOString(),
    };
    s.customerProfiles.push(p);
    const o = order(s, [eligible("seller-1")], real);
    attachOrder(s, o, p);
    return { s, p, o };
  }
  const setLeaves = (s: State, ms: number) => {
    s.shopItems.find((i) => i.id === ITEM)!.outDate = new Date(ms).toISOString();
  };

  it("an order for an item still in the shop is healthy", () => {
    const { s, o } = owned(100);
    expect(giftOrderHealth(s, o).state).toBe("OK");
    expect(giftOrderNotice(s, o, new Date(), "customer")?.level).toBe("ok");
  });
  it("flags an order whose item has left the shop, for the customer and for staff", () => {
    const { s, o } = owned(100);
    s.shopItems = s.shopItems.filter((i) => i.id !== ITEM);
    expect(giftOrderHealth(s, o).state).toBe("ITEM_LEFT");
    expect(giftOrderNotice(s, o, new Date(), "customer")?.message).toMatch(
      /No payment has been taken/,
    );
    expect(giftOrderNotice(s, o, new Date(), "admin")?.message).toMatch(/no longer in the Fortnite Item Shop/);
    o.paymentStatus = "VERIFIED";
    expect(giftOrderNotice(s, o, new Date(), "customer")?.message).toMatch(/refund/);
  });
  it("games are never judged by Item Shop rules", () => {
    const { s, o } = owned(100);
    o.orderType = "GAME";
    expect(giftOrderHealth(s, o).state).toBe("NOT_APPLICABLE");
  });
  it("a gone item moves the order to the 'problem' queue", () => {
    const { s, o } = owned(100);
    expect(orderQueue(s, o)).not.toBe("problem");
    s.shopItems = s.shopItems.filter((i) => i.id !== ITEM);
    expect(orderQueue(s, o)).toBe("problem");
  });
  it("payment cannot start for an item that has left the shop", () => {
    const { s, p, o } = owned(100);
    setLeaves(s, Date.now() - H);
    expect(() =>
      beginPaymentSession(s, o.id, p.id, "payment-telebirr"),
    ).toThrow(/No payment has been taken/);
    expect(o.paymentSession).toBeUndefined();
  });
  it("payment cannot start when the delivery would land after the item leaves", () => {
    const { s, p, o } = owned(100);
    setLeaves(s, Date.now() + 11 * H);
    // ten more hours of friendship, plus the delivery buffer, overruns 11 hours
    expect(() =>
      beginPaymentSession(s, o.id, p.id, "payment-telebirr", {
        facts: [eligible("seller-1", 10)],
      }),
    ).toThrow(/can't deliver this item in time/);
    // unknown friendship is planned as the best case, so it is not refused
    expect(
      beginPaymentSession(s, o.id, p.id, "payment-telebirr", { facts: null })
        .methodId,
    ).toBe("payment-telebirr");
  });
  it("payment starts normally for a deliverable item", () => {
    const { s, p, o } = owned(100);
    const session = beginPaymentSession(s, o.id, p.id, "payment-telebirr", {
      facts: [eligible("seller-1")],
    });
    expect(session.methodId).toBe("payment-telebirr");
  });
  it("a customer who already paid is never refused by the guard", () => {
    const { s, o } = owned(100);
    o.paymentStatus = "VERIFIED";
    s.shopItems = s.shopItems.filter((i) => i.id !== ITEM);
    expect(() => assertGiftDeliverable(s, o)).not.toThrow();
  });
  it("an unpaid order whose item left can be cancelled, but one in payment review cannot", () => {
    const { s, p, o } = owned(100);
    beginPaymentSession(s, o.id, p.id, "payment-telebirr", {
      facts: [eligible("seller-1")],
    });
    submitPayment(s, o.id, p.id, "payment-telebirr", "REFERENCE123");
    expect(() => cancelPaymentSession(s, o.id, p.id)).toThrow(
      /currently being verified/,
    );
    expect(o.status).not.toBe("CANCELLED");
    const second = owned(100);
    expect(cancelPaymentSession(second.s, second.o.id, second.p.id).status).toBe(
      "CANCELLED",
    );
  });
});

describe("admin handling of gift orders", () => {
  it("leaves an explicit note when staff act on an order whose item left the shop", () => {
    const s = shop(100);
    const o = order(s, [eligible("seller-1")]);
    const admin = s.staff[0];
    updateOrder(s, { orderId: o.id, action: "approve-availability" }, admin, NOW);
    // The item rotates out of the shop while the order waits.
    s.shopItems = s.shopItems.filter((i) => i.id !== ITEM);
    updateOrder(
      s,
      { orderId: o.id, action: "verify-payment", reference: "REF-1" },
      admin,
      NOW,
    );
    expect(o.adminNotes).toContain(ITEM_LEFT_NOTE);
    // added once, however many times it is attempted
    addAdminNote(o, ITEM_LEFT_NOTE);
    expect(o.adminNotes.split(ITEM_LEFT_NOTE).length - 1).toBe(1);
  });
  it("closing a chat cannot deliver an unpaid order", () => {
    const s = shop(100);
    const o = order(s, [eligible("seller-1")]);
    expect(() => assertOrderReadyForFulfillment(s, o)).toThrow(/Verify payment/);
  });
  it("a paid gift that still needs its friendship verified is not ready", () => {
    const s = shop(100);
    const o = order(s, [eligible("seller-1", 10)]);
    o.paymentStatus = "VERIFIED";
    expect(() => assertOrderReadyForFulfillment(s, o)).toThrow(/friendship/);
  });
  it("completing a gift writes it to the fulfillment ledger that counts a bot's gifts", () => {
    const s = shop(100);
    const o = order(s, [eligible("seller-1")]);
    o.paymentStatus = "VERIFIED";
    o.sellerAccountId = "seller-1";
    s.orderRequirements.find((r) => r.orderId === o.id)!.requireFriendRequest = false;
    expect(() => assertOrderReadyForFulfillment(s, o)).not.toThrow();
    completeOrderDelivery(s, o, NOW.toISOString());
    expect(o.status).toBe("COMPLETED");
    expect(o.fulfillmentStatus).toBe("DELIVERED");
    expect(s.giftFulfillments).toEqual([
      expect.objectContaining({ orderId: o.id, sellerAccountId: "seller-1" }),
    ]);
  });
});

describe("background sync of gifting accounts", () => {
  it("picks live, active accounts whose numbers are older than an hour, oldest first", () => {
    const s = shop();
    const [a, b, c] = s.sellerAccounts;
    for (const x of [a, b, c]) x.epicAccountId = `epic-${x.id}`;
    a.giftingSyncedAt = new Date(NOW.getTime() - 30 * 60_000).toISOString();
    b.giftingSyncedAt = new Date(NOW.getTime() - 5 * H).toISOString();
    c.giftingSyncedAt = null;
    expect(staleBotIds(s, NOW.getTime())).toEqual([c.id, b.id]);
  });
  it("skips accounts that are disabled, archived or have no credentials", () => {
    const s = shop();
    const [a, b, c] = s.sellerAccounts;
    a.epicAccountId = "x";
    a.isEnabled = false;
    b.epicAccountId = "y";
    b.isDeleted = true;
    c.epicAccountId = null;
    c.accountReference = null;
    expect(staleBotIds(s, NOW.getTime())).toEqual([]);
  });
});
