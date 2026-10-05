import { describe, expect, it } from "vitest";
import { createSeed } from "../src/lib/seed";
import { upgradeWorkflowState } from "../src/lib/workflow-defaults";
import { createOrder } from "../src/lib/orders";
import { autoAssignWaitingSellers, orderQueue } from "../src/lib/manual-workflow";
import { claimConversationForStaff } from "../src/lib/portal-workflow";

const now = new Date();
const input = () => ({
  orderType: "FORTNITE_GIFT" as const,
  productId: "v2:/mock-shop-1",
  epicUsername: "Auto.Player",
  telegramUsername: "auto_player",
  customerRegion: "ET",
  acceptedPolicy: true,
  identityConfirmed: true,
  giftConfirmed: true,
  idempotencyKey: crypto.randomUUID(),
});

/** A paid, approved order that has no Epic account yet (it reached "assign a seller"). */
function waitingOrder(mode: "AUTO_ASSIGN" | "MANUAL") {
  const s = upgradeWorkflowState(createSeed());
  s.settings.sellerAssignmentMode = "MANUAL";
  const o = createOrder(s, input(), "token", now);
  o.sellerAccountId = null;
  o.paymentStatus = "VERIFIED";
  s.settings.sellerAssignmentMode = mode;
  return { s, o };
}

describe("automatic Epic account assignment", () => {
  it("does nothing when assignment is manual", () => {
    const { s, o } = waitingOrder("MANUAL");
    expect(orderQueue(s, o, now)).toBe("assignment");
    expect(autoAssignWaitingSellers(s, now)).toBe(0);
    expect(o.sellerAccountId).toBeNull();
  });

  it("assigns a paid, approved order that has no Epic account", () => {
    const { s, o } = waitingOrder("AUTO_ASSIGN");
    expect(orderQueue(s, o, now)).toBe("assignment");
    expect(autoAssignWaitingSellers(s, now)).toBe(1);
    expect(o.sellerAccountId).toBeTruthy();
    expect(orderQueue(s, o, now)).not.toBe("assignment");
  });

  it("never changes an order that already has an Epic account", () => {
    const { s, o } = waitingOrder("AUTO_ASSIGN");
    o.sellerAccountId = "kept-account";
    expect(autoAssignWaitingSellers(s, now)).toBe(0);
    expect(o.sellerAccountId).toBe("kept-account");
  });

  it("assigns unpaid approved orders too, exactly as checkout does in this mode", () => {
    const { s, o } = waitingOrder("AUTO_ASSIGN");
    o.paymentStatus = "NOT_SUBMITTED";
    expect(autoAssignWaitingSellers(s, now)).toBe(1);
    expect(o.sellerAccountId).toBeTruthy();
  });

  it("leaves closed orders alone", () => {
    const { s, o } = waitingOrder("AUTO_ASSIGN");
    o.status = "CANCELLED";
    expect(autoAssignWaitingSellers(s, now)).toBe(0);
    expect(o.sellerAccountId).toBeNull();
  });
});

describe("claiming a conversation for staff", () => {
  it("assigns an unassigned chat once and never overrides an existing assignee", () => {
    const s = createSeed();
    const o = createOrder(s, { ...input(), orderType: "GAME", productId: "game-1" }, "t", now);
    s.conversations.push({
      id: "conv-1",
      orderId: o.id,
      assignedStaffId: null,
      assignedAt: null,
    } as never);
    claimConversationForStaff(s, [o.id], "staff-a");
    expect(s.conversations[0].assignedStaffId).toBe("staff-a");
    claimConversationForStaff(s, [o.id], "staff-b");
    expect(s.conversations[0].assignedStaffId).toBe("staff-a");
  });
});
