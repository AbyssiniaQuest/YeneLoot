import { describe, expect, it } from "vitest";
import { portalFixture } from "./portal.test";
import { createOrder } from "../src/lib/orders";
import { attachOrder } from "../src/lib/portal-workflow";
import { orderQueue } from "../src/lib/manual-workflow";
import { orderStage } from "../src/lib/order-stage";
import { adminBadges } from "../src/lib/admin-badges";
import {
  customerOpenOrders,
  nextOrderNeedingAction,
  todayCount,
  todaySections,
} from "../src/lib/today";

const input = () => ({
  orderType: "GAME" as const,
  productId: "game-1",
  epicUsername: "Today.Player",
  telegramUsername: "today_player",
  customerRegion: "ET",
  acceptedPolicy: true,
  identityConfirmed: true,
  giftConfirmed: true,
  idempotencyKey: crypto.randomUUID(),
});

function twoOrders() {
  const { s, p, o, c } = portalFixture();
  const second = createOrder(s, { ...input(), idempotencyKey: crypto.randomUUID() }, "tok2");
  attachOrder(s, second, p);
  return { s, p, first: o, second, c };
}

describe("Today list", () => {
  it("sections always run payment, ready, problem, review", () => {
    const { s } = twoOrders();
    expect(todaySections(s).map((x) => x.stage)).toEqual(["payment", "ready", "problem", "review"]);
  });

  it("puts each order in one section and groups one customer's orders together", () => {
    const { s, first, second } = twoOrders();
    first.paymentStatus = "MANUAL_REVIEW";
    second.paymentStatus = "AUTO_VERIFIED_AWAITING_ADMIN";
    const payment = todaySections(s).find((x) => x.stage === "payment")!;
    expect(payment.count).toBe(2);
    expect(payment.groups).toHaveLength(1);
    expect(payment.groups[0].customerName).toBe("test_player");
    expect(payment.groups[0].items.map((i) => i.order.id)).toEqual([first.id, second.id]);
    expect(todayCount(s)).toBeGreaterThanOrEqual(2);
  });

  it("a cart's single payment is approved from one row only", () => {
    const { s, first, second } = twoOrders();
    first.paymentStatus = second.paymentStatus = "MANUAL_REVIEW";
    s.paymentVerifications.push({
      id: "v1",
      orderId: first.id,
      orderIds: [first.id, second.id],
      status: "MANUAL_REVIEW",
      createdAt: new Date().toISOString(),
    } as never);
    const items = todaySections(s).find((x) => x.stage === "payment")!.groups[0].items;
    expect(items.filter((i) => i.verification).length).toBe(1);
    expect(items.find((i) => !i.verification)?.sharedPaymentWith).toBe(first.orderNumber);
  });

  it("the next order follows the Today priority and skips the current one", () => {
    const { s, first, second } = twoOrders();
    first.paymentStatus = "MANUAL_REVIEW";
    const next = nextOrderNeedingAction(s, second.id)!;
    expect(next.orderId).toBe(first.id);
    expect(next.stage).toBe("payment");
    expect(next.href).toMatch(/^\/admin\/(chats|orders)\//);
    // With nothing else open the link disappears.
    for (const o of s.orders) if (o.id !== first.id) o.status = "CANCELLED";
    expect(nextOrderNeedingAction(s, first.id)).toBeNull();
  });

  it("lists the same customer's other open orders, not closed ones", () => {
    const { s, first, second } = twoOrders();
    expect(customerOpenOrders(s, first).map((x) => x.orderId)).toEqual([second.id]);
    second.status = "COMPLETED";
    expect(customerOpenOrders(s, first)).toEqual([]);
  });
});

describe("one rule for the payment counts", () => {
  it("the Payments badge equals the Check payment stage, even when an item left the shop", () => {
    const { s, first, second } = twoOrders();
    first.paymentStatus = "MANUAL_REVIEW";
    second.paymentStatus = "PENDING";
    const stagePayments = s.orders.filter((o) => orderStage(s, o) === "payment").length;
    expect(adminBadges(s, "x").payments).toBe(stagePayments);
    expect(stagePayments).toBe(2);
  });

  it("an order whose payment waits for a person stays in Check payment before delivery problems", () => {
    const { s, first } = twoOrders();
    first.paymentStatus = "MANUAL_REVIEW";
    expect(orderQueue(s, first)).toBe("payment");
    first.status = "FAILED";
    // A failed order is a problem whatever its payment says.
    expect(orderQueue(s, first)).toBe("problem");
  });
});
