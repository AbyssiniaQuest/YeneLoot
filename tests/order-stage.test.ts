import { describe, it, expect } from "vitest";
import { createSeed } from "../src/lib/seed";
import { createOrder } from "../src/lib/orders";
import {
  approvalFor,
  orderQueue,
  renewExpiredApproval,
} from "../src/lib/manual-workflow";
import {
  ORDER_STAGES,
  orderNextStep,
  orderStage,
} from "../src/lib/order-stage";
import { adminBadges } from "../src/lib/admin-badges";
import { ADMIN_NAV_DEFINITIONS } from "../src/lib/admin-nav";

const input = () => ({
  orderType: "GAME" as const,
  productId: "game-1",
  epicUsername: "Stage.Player",
  telegramUsername: "stage_player",
  customerRegion: "ET",
  acceptedPolicy: true,
  identityConfirmed: true,
  giftConfirmed: true,
  idempotencyKey: crypto.randomUUID(),
});

describe("order stages", () => {
  it("every order lands in exactly one known stage that agrees with the queue", () => {
    const s = createSeed();
    const o = createOrder(s, input(), "tok");
    const stage = orderStage(s, o);
    expect(ORDER_STAGES.map((x) => x.id)).toContain(stage);
    expect(orderQueue(s, o) ? stage !== "done" : stage === "done").toBe(true);
    expect(orderNextStep(s, o).length).toBeGreaterThan(10);
  });

  it("a payment waiting for a person is a payment stage, not waiting-for-customer", () => {
    const s = createSeed();
    const o = createOrder(s, input(), "tok");
    for (const paymentStatus of ["MANUAL_REVIEW", "AUTO_VERIFIED_AWAITING_ADMIN", "PENDING"] as const) {
      o.paymentStatus = paymentStatus;
      expect(orderStage(s, o)).toBe("payment");
    }
  });

  it("closed orders are done", () => {
    const s = createSeed();
    const o = createOrder(s, input(), "tok");
    o.status = "COMPLETED";
    expect(orderStage(s, o)).toBe("done");
  });
});

describe("expired automatic approval", () => {
  it("is renewed when payment starts, but a person's decision is not touched", () => {
    const s = createSeed();
    const o = createOrder(s, input(), "tok");
    const a = approvalFor(s, o)!;
    a.expiresAt = new Date(Date.now() - 1000).toISOString();
    renewExpiredApproval(s, o);
    expect(Date.parse(a.expiresAt!)).toBeGreaterThan(Date.now());
    a.expiresAt = new Date(Date.now() - 1000).toISOString();
    a.adminId = "someone";
    const before = a.expiresAt;
    renewExpiredApproval(s, o);
    expect(a.expiresAt).toBe(before);
  });
});

describe("menu", () => {
  it("shows Chats and Payments with badges, and no separate Friendships item", () => {
    const items = ADMIN_NAV_DEFINITIONS.flatMap((g) => g.items);
    expect(items.find((i) => i.href === "/admin/chats")?.badge).toBe("chats");
    expect(items.find((i) => i.href === "/admin/payments")?.badge).toBe("payments");
    expect(items.some((i) => i.href === "/admin/friendships")).toBe(false);
  });

  it("badge counts follow the pages they link to", () => {
    const s = createSeed();
    const o = createOrder(s, input(), "tok");
    o.paymentStatus = "MANUAL_REVIEW";
    const b = adminBadges(s, "admin-1");
    expect(b.orders).toBeGreaterThan(0);
    expect(b.chats).toBeGreaterThanOrEqual(0);
    // One rule: the Payments badge equals the Orders "Check payment" stage.
    expect(b.payments).toBe(s.orders.filter((x) => orderStage(s, x) === "payment").length);
    expect(b.payments).toBeGreaterThan(0);
  });
});
