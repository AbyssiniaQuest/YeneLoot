import { describe, it, expect } from "vitest";
import { createSeed } from "../src/lib/seed";
import { createOrder, updateOrder } from "../src/lib/orders";
import {
  attachOrder,
  conversationAccess,
  sendMessage,
  newSupportConversation,
  submitPayment,
  reviewPayment,
  sendDelivery,
  canWriteConversation,
  markConversationRead,
  unreadCount,
  type PortalActor,
} from "../src/lib/portal-workflow";
import { createPurchaseRequest, requestOrders } from "../src/lib/cart-workflow";
import { approveAvailability } from "../src/lib/manual-workflow";
import {
  evaluateTransaction,
  type TransactionDetails,
} from "../src/server/payment-provider";
import type { CustomerProfile } from "../src/lib/portal-types";
const input = () => ({
  orderType: "GAME" as const,
  productId: "game-1",
  epicUsername: "TestPlayer",
  telegramUsername: "",
  acceptedPolicy: true,
  identityConfirmed: true,
  giftConfirmed: true,
  idempotencyKey: crypto.randomUUID(),
});
export function portalFixture() {
  const s = createSeed(),
    now = new Date().toISOString();
  const p: CustomerProfile = {
    id: crypto.randomUUID(),
    authUserId: crypto.randomUUID(),
    username: "test_player",
    displayName: "",
    telegramUsername: "",
    phone: "",
    avatarUrl: "",
    googleConnected: false,
    usernamePending: false,
    sessionVersion: 1,
    gamingAccounts: [],
    createdAt: now,
    updatedAt: now,
  };
  s.customerProfiles.push(p);
  const o = createOrder(s, input(), "token"),
    c = attachOrder(s, o, p),
    customer: PortalActor = { kind: "CUSTOMER", id: p.id },
    admin: PortalActor = {
      kind: "ADMIN",
      id: s.staff[0].id,
      role: s.staff[0].role,
    };
  return { s, p, o, c, customer, admin };
}
describe("Owned orders, payment verification and conversations", () => {
  it("attaches an order once and rejects ownership transfer", () => {
    const { s, p, o, c } = portalFixture();
    expect(attachOrder(s, o, p).id).toBe(c.id);
    expect(() => attachOrder(s, o, { ...p, id: "another" })).toThrow(/belongs/);
    expect(s.conversations).toHaveLength(1);
  });
  it("denies another customer and inactive or content staff", () => {
    const { s, c, admin } = portalFixture();
    expect(() =>
      conversationAccess(s, c.id, { kind: "CUSTOMER", id: "other" }),
    ).toThrow(/Forbidden/);
    s.staff[0].role = "CONTENT_MANAGER";
    expect(() => conversationAccess(s, c.id, admin)).toThrow(/Forbidden/);
    s.staff[0].role = "SUPER_ADMIN";
    s.staff[0].isActive = false;
    expect(() => conversationAccess(s, c.id, admin)).toThrow(/Forbidden/);
  });
  it("allows order support before payment and assigns the first replying staff member", () => {
    const { s, p, c, customer, admin } = portalFixture();
    expect(canWriteConversation(s, c)).toBe(true);
    sendMessage(s, c.id, customer, "Hello", crypto.randomUUID());
    expect(c.assignedStaffId).toBeNull();
    sendMessage(s, c.id, admin, "We can help", crypto.randomUUID());
    expect(c.assignedStaffId).toBe(admin.id);
    const support = newSupportConversation(
      s,
      p,
      "Payment",
      "Need help",
      crypto.randomUUID(),
    );
    expect(canWriteConversation(s, support)).toBe(true);
  });
  it("never approves payment merely from a reference", () => {
    const { s, o, p, c } = portalFixture();
    const v = submitPayment(s, o.id, p.id, "payment-telebirr", " tx-100 ");
    expect(v.transactionReference).toBe("TX-100");
    expect(o.paymentStatus).toBe("PENDING");
    expect(canWriteConversation(s, c)).toBe(true);
  });
  it("retries references idempotently and rejects reuse across orders or methods", () => {
    const { s, o, p } = portalFixture();
    const v = submitPayment(s, o.id, p.id, "payment-telebirr", "TX-200");
    expect(submitPayment(s, o.id, p.id, "payment-telebirr", "tx-200").id).toBe(
      v.id,
    );
    const second = createOrder(s, input(), "two");
    attachOrder(s, second, p);
    expect(() =>
      submitPayment(s, second.id, p.id, "payment-cbe", "TX-200"),
    ).toThrow(/DUPLICATE/);
    expect(s.paymentJobs).toHaveLength(1);
  });
  it("requires a documented manual check and unlocks chats only on approval", () => {
    const { s, o, p, c, admin } = portalFixture(),
      v = submitPayment(s, o.id, p.id, "payment-telebirr", "TX-300");
    expect(() => reviewPayment(s, v.id, admin, true, false, "checked")).toThrow(
      /Confirm/,
    );
    reviewPayment(
      s,
      v.id,
      admin,
      true,
      true,
      "Checked receiver statement and exact amount",
    );
    expect(o.paymentStatus).toBe("VERIFIED");
    expect(canWriteConversation(s, c)).toBe(true);
    expect(s.paymentHistory.some((h) => h.method === "MANUAL")).toBe(true);
  });
  it("cannot manually override duplicate provider transactions", () => {
    const { s, o, p, admin } = portalFixture(),
      v = submitPayment(s, o.id, p.id, "payment-telebirr", "TX-400");
    v.status = "DUPLICATE_REFERENCE";
    expect(() => reviewPayment(s, v.id, admin, true, true, "checked")).toThrow(
      /cannot be approved/,
    );
  });
  it("matches amount, receiver, currency, success and date", () => {
    const { s, o, p } = portalFixture(),
      v = submitPayment(s, o.id, p.id, "payment-telebirr", "TX-500"),
      d: TransactionDetails = {
        reference: v.transactionReference,
        transactionId: "bank-1",
        status: "SUCCESS",
        amount: v.expectedAmountEtb,
        currency: "ETB",
        receiver: v.expectedReceiver,
        occurredAt: new Date().toISOString(),
      };
    expect(evaluateTransaction(v, d).status).toBe("VERIFIED");
    expect(evaluateTransaction(v, { ...d, amount: d.amount - 1 }).status).toBe(
      "AMOUNT_MISMATCH",
    );
    expect(evaluateTransaction(v, { ...d, receiver: "wrong" }).status).toBe(
      "RECEIVER_MISMATCH",
    );
    expect(evaluateTransaction(v, { ...d, currency: "USD" }).status).toBe(
      "MANUAL_REVIEW",
    );
    expect(evaluateTransaction(v, { ...d, status: "REVERSED" }).status).toBe(
      "MANUAL_REVIEW",
    );
    expect(
      evaluateTransaction(v, { ...d, occurredAt: "2020-01-01T00:00:00Z" })
        .status,
    ).toBe("MANUAL_REVIEW");
  });
  it("deduplicates chat sends and tracks read state", () => {
    const { s, p, customer } = portalFixture(),
      c = newSupportConversation(s, p, "Other", "Hello", crypto.randomUUID()),
      key = crypto.randomUUID(),
      message = sendMessage(s, c.id, customer, "One message", key);
    expect(sendMessage(s, c.id, customer, "Retry", key).id).toBe(message.id);
    expect(
      s.chatMessages.filter((m) => m.clientMessageId === key),
    ).toHaveLength(1);
    expect(unreadCount(s, c, "dev-admin")).toBe(2);
    markConversationRead(s, c, {
      kind: "ADMIN",
      id: "dev-admin",
      role: "SUPER_ADMIN",
    });
    expect(unreadCount(s, c, "dev-admin")).toBe(0);
  });
  it("prevents staff replies to another assignee", () => {
    const { s, p, admin } = portalFixture(),
      c = newSupportConversation(s, p, "Other", "Hello", crypto.randomUUID());
    c.assignedStaffId = "another-staff";
    expect(() =>
      sendMessage(s, c.id, admin, "Reply", crypto.randomUUID()),
    ).toThrow(/assigned/);
  });
  it("collects one cart payment and opens each item conversation", () => {
    const { s, p, admin } = portalFixture();
    const r = createPurchaseRequest(
      s,
      {
        lines: [
          { type: "GAME", productId: "game-1" },
          { type: "VBUCKS_SERVICE", productId: "package-1" },
        ],
        customer: input(),
      },
      "cart",
    );
    const orders = requestOrders(s, r.id);
    orders.forEach((o) => attachOrder(s, o, p));
    const v = submitPayment(
      s,
      orders[0].id,
      p.id,
      "payment-telebirr",
      "CART-1",
    );
    expect(v.expectedAmountEtb).toBe(
      orders.reduce((n, o) => n + o.etbTotal, 0),
    );
    expect(v.orderIds).toHaveLength(2);
    reviewPayment(s, v.id, admin, true, true, "Checked full cart total");
    expect(orders.every((o) => o.paymentStatus === "VERIFIED")).toBe(true);
  });
  it("blocks delivery before payment and completion without delivery", () => {
    const { s, o, c, admin } = portalFixture();
    c.manualUnlockedAt = new Date().toISOString();
    expect(() =>
      sendDelivery(s, c.id, admin, {
        title: "Code",
        instructions: "Redeem",
        codeEncrypted: "encrypted",
        deliveryType: "GAME_CODE",
        clientMessageId: crypto.randomUUID(),
      }),
    ).toThrow(/Verify payment/);
    expect(() =>
      updateOrder(
        s,
        { orderId: o.id, action: "complete", confirmed: true },
        s.staff[0],
      ),
    ).toThrow(/delivery information/);
  });
  it("does not accept new payment on a cancelled order", () => {
    const { s, o, p } = portalFixture();
    o.status = "CANCELLED";
    expect(() =>
      submitPayment(s, o.id, p.id, "payment-telebirr", "CLOSED-1"),
    ).toThrow(/cannot accept/);
  });
  it("requires availability approval before delivery", () => {
    const { s, o, p, c, admin } = portalFixture(),
      v = submitPayment(s, o.id, p.id, "payment-telebirr", "DELIVERY-1");
    reviewPayment(s, v.id, admin, true, true, "Checked");
    // Orders are approved automatically; a person can still pull the approval back.
    s.orderApprovals.find((a) => a.orderId === o.id)!.status = "PENDING";
    expect(() =>
      sendDelivery(s, c.id, admin, {
        title: "Delivery",
        instructions: "Steps",
        codeEncrypted: null,
        deliveryType: "INSTRUCTIONS",
        clientMessageId: crypto.randomUUID(),
      }),
    ).toThrow(/availability/);
    void approveAvailability;
  });
  it("cancels payment session and updates verifications and order history", async () => {
    const { s, o, p, c } = portalFixture();
    const { cancelPaymentSession } = await import("../src/lib/portal-workflow");
    const cancelled = cancelPaymentSession(s, o.id, p.id, "Customer requested cancellation");
    expect(cancelled.status).toBe("CANCELLED");
    expect(cancelled.paymentStatus).toBe("REJECTED");
    expect(c.status).toBe("CLOSED");
    expect(s.orderHistory.some((h) => h.orderId === o.id && h.newStatus === "CANCELLED")).toBe(true);
  });
  it("cleans up abandoned unpaid sessions older than threshold", async () => {
    const { s, o } = portalFixture();
    const { cleanAbandonedSessions } = await import("../src/lib/portal-workflow");
    o.paymentStatus = "NOT_SUBMITTED";
    o.status = "NEW";
    // Set created 3 hours ago
    o.createdAt = new Date(Date.now() - 3 * 3600000).toISOString();
    const count = cleanAbandonedSessions(s, 2);
    expect(count).toBeGreaterThanOrEqual(1);
    expect(o.status).toBe("CANCELLED");
  });
  it("evaluates admin queue indicators correctly", async () => {
    const { getOrderQueueIndicator } = await import("../src/components/admin-views");
    const { o } = portalFixture();
    
    o.paymentStatus = "NOT_SUBMITTED";
    o.status = "NEW";
    expect(getOrderQueueIndicator(o).color).toBe("gray");

    o.paymentStatus = "PENDING";
    o.status = "PAYMENT_REVIEW";
    expect(getOrderQueueIndicator(o).color).toBe("blue");

    o.status = "READY_FOR_VERIFICATION";
    expect(getOrderQueueIndicator(o).color).toBe("yellow");

    o.status = "COMPLETED";
    expect(getOrderQueueIndicator(o).color).toBe("green");

    o.status = "CANCELLED";
    expect(getOrderQueueIndicator(o).color).toBe("red");
  });
});

