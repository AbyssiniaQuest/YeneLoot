import { approveAvailability } from "../src/lib/manual-workflow";
import { it, expect } from "vitest";
import { randomUUID } from "node:crypto";
import { createSeed } from "../src/lib/seed";
import { createOrder, updateOrder } from "../src/lib/orders";
const now = new Date("2026-09-19T12:00:00Z");
const input = () => ({
  orderType: "GAME" as const,
  productId: "game-1",
  epicUsername: "Player",
  telegramUsername: "test_player",
  acceptedPolicy: true,
  identityConfirmed: true,
  giftConfirmed: true,
  idempotencyKey: randomUUID(),
});
it("seller reassignment can record a new friendship and prevents early verification", () => {
  const s = createSeed(),
    admin = s.staff[0],
    o = createOrder(
      s,
      {
        ...input(),
        orderType: "FORTNITE_GIFT",
        productId: s.shopItems[0].id,
      },
      "token",
      now,
    );
  updateOrder(
    s,
    {
      orderId: o.id,
      action: "assign-seller",
      sellerAccountId: s.sellerAccounts[1].id,
    },
    admin,
    now,
  );
  expect(o.estimatedEligibilityAt).toBeNull();
  updateOrder(
    s,
    {
      orderId: o.id,
      action: "record-friendship",
      friendRequestSentAt: "2026-09-19T10:00:00Z",
    },
    admin,
    now,
  );
  expect(() =>
    updateOrder(s, { orderId: o.id, action: "verify-friendship" }, admin, now),
  ).toThrow("waiting period");
  updateOrder(
    s,
    { orderId: o.id, action: "verify-friendship" },
    admin,
    new Date("2026-09-21T10:01:00Z"),
  );
  expect(o.friendshipVerifiedAt).not.toBeNull();
});
it("partial refunds preserve completed delivery while further refunds remain capped", () => {
  const s = createSeed(),
    a = s.staff[0],
    o = createOrder(s, input(), "token", now);
  approveAvailability(s, o, a, true, "Test availability", now);
  updateOrder(s, { orderId: o.id, action: "verify-payment" }, a, now);
  updateOrder(s, { orderId: o.id, action: "complete" }, a, now);
  updateOrder(
    s,
    {
      orderId: o.id,
      action: "refund",
      amount: 100,
      reason: "CUSTOMER_REQUEST",
    },
    a,
    now,
  );
  updateOrder(
    s,
    {
      orderId: o.id,
      action: "complete-refund",
      refundId: s.refunds.at(-1)!.id,
      reference: "TRANSFER",
    },
    a,
    now,
  );
  expect(o.refundStatus).toBe("PARTIAL");
  expect(o.status).toBe("COMPLETED");
  expect(() =>
    updateOrder(
      s,
      { orderId: o.id, action: "refund", amount: o.etbTotal, reason: "OTHER" },
      a,
      now,
    ),
  ).toThrow("exceeds");
});
