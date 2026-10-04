import { describe, it, expect } from "vitest";
import { createSeed } from "../src/lib/seed";
import { createOrder, updateOrder, tokenHash } from "../src/lib/orders";
import {
  createPurchaseRequest,
  requestOrders,
  requestMessage,
  quoteCart,
} from "../src/lib/cart-workflow";
import {
  approvalFor,
  approveAvailability,
  availabilityApproved,
  matchingRelationships,
  orderQueue,
  reuseFriendship,
} from "../src/lib/manual-workflow";
import {
  activeFriendship,
  assignSeller,
  canProceedToPayment,
  recordFriendship,
} from "../src/lib/epic-workflow";
import { upgradeWorkflowState } from "../src/lib/workflow-defaults";
const now = new Date();
const customer = () => ({
  orderType: "GAME" as const,
  productId: "game-1",
  epicUsername: "Repeat.Player",
  telegramUsername: "repeat_player",
  customerRegion: "ET",
  acceptedPolicy: true,
  identityConfirmed: true,
  giftConfirmed: true,
  idempotencyKey: crypto.randomUUID(),
});
const lines = [
  { type: "GAME" as const, productId: "game-1" },
  { type: "FORTNITE_GIFT" as const, productId: "v2:/mock-shop-1" },
  { type: "VBUCKS_SERVICE" as const, productId: "package-1" },
];
it("direct V-Bucks orders use any visible admin package without gaming details", () => {
  const state = createSeed();
  state.settings.phoneField = "REQUIRED";
  state.settings.emailField = "REQUIRED";
  const extra = { ...state.packages[0], id: "admin-package-2", name: "New V-Bucks package", etbPrice: 2300, isVisible: true };
  state.packages.push(extra);
  const order = createOrder(state, {
    orderType: "VBUCKS_SERVICE",
    productId: extra.id,
    expectedTotal: extra.etbPrice,
    epicUsername: "",
    telegramUsername: "",
    acceptedPolicy: true,
    identityConfirmed: true,
    idempotencyKey: crypto.randomUUID(),
  }, "private-token");
  expect(order.status).toBe("PAYMENT_PENDING");
  expect(order.etbTotal).toBe(2300);
  expect(order.productTitleSnapshot).toBe(extra.name);
  expect(state.orderRequirements.find((item) => item.orderId === order.id)?.requireEpicUsername).toBe(false);
  expect(() => createOrder(state, {
    orderType: "VBUCKS_SERVICE", productId: extra.id, expectedTotal: 2200,
    epicUsername: "", telegramUsername: "", acceptedPolicy: true,
    identityConfirmed: true, idempotencyKey: crypto.randomUUID(),
  }, "another-token")).toThrow("price changed");
});
function previousFriendship() {
  const s = createSeed(),
    o = createOrder(
      s,
      {
        ...customer(),
        ...{
          orderType: "FORTNITE_GIFT" as const,
          productId: lines[1].productId,
        },
      },
      "token",
      now,
    );
  assignSeller(s, o, "seller-1", s.staff[0].id, "Initial", false, now);
  const f = activeFriendship(s, o)!;
  recordFriendship(
    s,
    o,
    {
      sellerAccountId: "seller-1",
      friendshipId: f.id,
      sentAt: new Date(now.getTime() - 49 * 3600000).toISOString(),
      confirmed: true,
    },
    now,
  );
  updateOrder(
    s,
    { orderId: o.id, action: "verify-friendship" },
    s.staff[0],
    now,
  );
  return { s, o, f };
}
describe("manual purchase requests", () => {
  it("rotates enabled Telegram support per checkout and keeps one contact for a whole cart", () => {
    const s = createSeed();
    s.contactMethods[0].isEnabled = true;
    s.contactMethods[0].value = "support_one";
    s.contactMethods.push({
      ...s.contactMethods[0],
      id: "support-two",
      value: "support_two",
      label: "Support two",
      sortOrder: 1,
    });
    const first = createPurchaseRequest(
      s,
      {
        lines,
        customer: { ...customer(), telegramUsername: "", customerRegion: "ET" },
      },
      "first",
      now,
    );
    expect(
      requestOrders(s, first.id).map(
        (order) => order.supportTelegramUsernameSnapshot,
      ),
    ).toEqual(["support_one", "support_one", "support_one"]);
    const second = createPurchaseRequest(
      s,
      { lines: [lines[0]], customer: { ...customer(), telegramUsername: "" } },
      "second",
      now,
    );
    expect(requestOrders(s, second.id)[0].supportTelegramUsernameSnapshot).toBe(
      "support_two",
    );
    const standalone = createOrder(
      s,
      { ...customer(), telegramUsername: "" },
      "standalone",
      now,
    );
    expect(standalone.supportTelegramUsernameSnapshot).toBe("support_one");
    s.contactMethods[1].isEnabled = false;
    const third = createPurchaseRequest(
      s,
      { lines: [lines[0]], customer: { ...customer(), telegramUsername: "" } },
      "third",
      now,
    );
    expect(requestOrders(s, third.id)[0].supportTelegramUsernameSnapshot).toBe(
      "support_one",
    );
    expect(requestOrders(s, second.id)[0].supportTelegramUsernameSnapshot).toBe(
      "support_two",
    );
  });
  it("groups different product types, locks server prices and keeps separate item orders", () => {
    const s = createSeed(),
      input = {
        lines,
        customer: {
          ...customer(),
          linkedIdentities: [
            { platformId: "identity-playstation", username: "Console.Player" },
          ],
        },
      };
    const request = createPurchaseRequest(s, input, "secret", now),
      orders = requestOrders(s, request.id);
    expect(orders).toHaveLength(3);
    expect(new Set(orders.map((o) => o.orderNumber)).size).toBe(3);
    expect(request.totalEtbSnapshot).toBe(quoteCart(s, lines).total);
    expect(orders.every((o) => o.accessTokenHash === tokenHash("secret"))).toBe(
      true,
    );
    // Availability is approved automatically; a gift still needs its friend request first.
    expect(orders.every((o) => availabilityApproved(s, o, now))).toBe(true);
    expect(
      orders
        .filter((o) => o.orderType === "FORTNITE_GIFT")
        .every((o) => !canProceedToPayment(s, o)),
    ).toBe(true);
    const message = requestMessage(s, request.id);
    expect(message).toContain(request.requestNumber);
    expect(message).toContain("Console.Player");
    expect(message.split("Console.Player")).toHaveLength(2);
    expect(message).not.toContain("secret");
    expect(message).not.toContain("undefined");
    s.settings.usdToEtbRate = 9999;
    expect(request.totalEtbSnapshot).toBe(
      orders.reduce((n, o) => n + o.etbTotal, 0),
    );
  });
  it("retries a request idempotently without duplicating its child orders", () => {
    const s = createSeed(),
      input = { lines, customer: customer() };
    const r = createPurchaseRequest(s, input, "secret", now),
      count = s.orders.length;
    expect(createPurchaseRequest(s, input, "secret", now).id).toBe(r.id);
    expect(s.orders).toHaveLength(count);
    expect(() => createPurchaseRequest(s, input, "wrong", now)).toThrow(
      "Duplicate",
    );
  });
  it("rejects duplicate items, unavailable products and unknown identity platforms", () => {
    const s = createSeed();
    expect(() => quoteCart(s, [lines[0], lines[0]])).toThrow();
    expect(() => quoteCart(s, [{ ...lines[0], productId: "missing" }])).toThrow(
      "unavailable",
    );
    expect(() =>
      createPurchaseRequest(
        s,
        {
          lines,
          customer: {
            ...customer(),
            linkedIdentities: [
              { platformId: "missing", username: "Console.Player" },
            ],
          },
        },
        "secret",
        now,
      ),
    ).toThrow("platform");
  });
  it("approves and fulfills one item without changing the rest of the request", () => {
    const s = createSeed(),
      r = createPurchaseRequest(
        s,
        { lines, customer: customer() },
        "secret",
        now,
      ),
      [game, gift, service] = requestOrders(s, r.id);
    updateOrder(
      s,
      { orderId: game.id, action: "approve-availability" },
      s.staff[0],
      now,
    );
    updateOrder(
      s,
      { orderId: game.id, action: "verify-payment" },
      s.staff[0],
      now,
    );
    updateOrder(s, { orderId: game.id, action: "complete" }, s.staff[0], now);
    updateOrder(
      s,
      {
        orderId: service.id,
        action: "decline-availability",
        note: "Package unavailable",
      },
      s.staff[0],
      now,
    );
    expect(game.status).toBe("COMPLETED");
    expect(service.status).toBe("CANCELLED");
    expect(gift.paymentStatus).toBe("NOT_SUBMITTED");
    expect(availabilityApproved(s, gift, now)).toBe(true);
    expect(orderQueue(s, gift, now)).not.toBe("reply");
  });
  it("approves availability automatically, expires it when unpaid and keeps it once paid", () => {
    const s = createSeed(),
      o = createOrder(s, customer(), "token", now);
    expect(availabilityApproved(s, o, now)).toBe(true);
    expect(approvalFor(s, o)?.note).toMatch(/automatically/);
    expect(canProceedToPayment(s, o)).toBe(true);
    const later = new Date(now.getTime() + 25 * 3600000);
    expect(availabilityApproved(s, o, later)).toBe(false);
    // An unpaid, expired approval puts the order back in front of a person…
    expect(orderQueue(s, o, later)).toBe("reply");
    // …but a verified payment keeps the order approved.
    updateOrder(
      s,
      { orderId: o.id, action: "verify-payment" },
      s.staff[0],
      later,
    );
    expect(availabilityApproved(s, o, later)).toBe(true);
    expect(() =>
      approveAvailability(s, o, s.staff[0], false, "Unavailable", later),
    ).toThrow("refund");
  });
  it("leaves a gift with no gifting account online for a person to approve", () => {
    const s = createSeed();
    for (const a of s.sellerAccounts) a.isEnabled = false;
    const o = createOrder(
      s,
      { ...customer(), orderType: "FORTNITE_GIFT", productId: lines[1].productId },
      "token",
      now,
    );
    expect(availabilityApproved(s, o, now)).toBe(false);
    expect(orderQueue(s, o, now)).toBe("reply");
  });
  it("puts submitted payments first and prevents losing unreviewed payment information", () => {
    const s = createSeed(),
      o = createOrder(s, customer(), "token", now);
    o.paymentStatus = "PENDING";
    expect(orderQueue(s, o, now)).toBe("payment");
    expect(() =>
      approveAvailability(s, o, s.staff[0], false, "Unavailable", now),
    ).toThrow("Review the submitted payment");
  });
  it("requires order permissions to approve availability", () => {
    const s = createSeed(),
      o = createOrder(s, customer(), "token", now);
    expect(() =>
      approveAvailability(
        s,
        o,
        { ...s.staff[0], role: "CONTENT_MANAGER" },
        true,
        "",
        now,
      ),
    ).toThrow();
  });
});
describe("returning customer friendship", () => {
  it("suggests a known relationship without automatically verifying a new order", () => {
    const { s } = previousFriendship(),
      o = createOrder(
        s,
        {
          ...customer(),
          orderType: "FORTNITE_GIFT",
          productId: lines[1].productId,
        },
        "newtoken",
        now,
      );
    expect(matchingRelationships(s, o)).toHaveLength(1);
    expect(o.friendshipVerifiedAt).toBeNull();
    expect(() =>
      reuseFriendship(
        s,
        o,
        s.verifiedFriendships[0].id,
        s.staff[0],
        false,
        now,
      ),
    ).toThrow("Confirm");
    reuseFriendship(s, o, s.verifiedFriendships[0].id, s.staff[0], true, now);
    expect(activeFriendship(s, o)?.status).toBe("VERIFIED");
    expect(s.friendshipReuses.filter((r) => r.orderId === o.id)).toHaveLength(
      1,
    );
    expect(canProceedToPayment(s, o)).toBe(true);
  });
  it("never reuses a different region, recipient, seller or revoked relationship", () => {
    const { s } = previousFriendship(),
      o = createOrder(
        s,
        {
          ...customer(),
          orderType: "FORTNITE_GIFT",
          productId: lines[1].productId,
        },
        "newtoken",
        now,
      ),
      r = s.verifiedFriendships[0];
    o.customerRegion = "US";
    expect(matchingRelationships(s, o)).toHaveLength(0);
    o.customerRegion = "ET";
    o.epicUsername = "Other.Player";
    expect(matchingRelationships(s, o)).toHaveLength(0);
    o.epicUsername = "Repeat.Player";
    assignSeller(s, o, "seller-2", s.staff[0].id, "Initial", false, now);
    expect(() => reuseFriendship(s, o, r.id, s.staff[0], true, now)).toThrow(
      "Change the assigned seller",
    );
    r.status = "REVOKED";
    expect(matchingRelationships(s, o)).toHaveLength(0);
  });
  it("permits reconfirming a long-standing verified friendship", () => {
    const { s } = previousFriendship(),
      o = createOrder(
        s,
        {
          ...customer(),
          orderType: "FORTNITE_GIFT",
          productId: lines[1].productId,
        },
        "newtoken",
        now,
      ),
      r = s.verifiedFriendships[0];
    r.friendshipSince = new Date(now.getTime() - 800 * 86400000).toISOString();
    reuseFriendship(s, o, r.id, s.staff[0], true, now);
    expect(activeFriendship(s, o)?.sentAt).toBe(r.friendshipSince);
    expect(activeFriendship(s, o)?.status).toBe("VERIFIED");
  });
  it("backfills prior manual checks once without reviving a revoked relationship", () => {
    const { s } = previousFriendship();
    s.verifiedFriendships = [];
    s.customerAccounts = [];
    upgradeWorkflowState(s);
    expect(s.verifiedFriendships).toHaveLength(1);
    s.verifiedFriendships[0].status = "REVOKED";
    upgradeWorkflowState(s);
    expect(s.verifiedFriendships).toHaveLength(1);
    expect(s.verifiedFriendships[0].status).toBe("REVOKED");
  });
});
