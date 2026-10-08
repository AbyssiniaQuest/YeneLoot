import { afterEach, describe, expect, it, vi } from "vitest";
import { DatabaseSync } from "node:sqlite";
import { migratePortal } from "../src/server/portal-sqlite";
import { evaluateVerifyEt } from "../src/lib/verify-et";
import { VerifyEtPaymentVerificationProvider } from "../src/server/verify-et-provider";
import { beginPaymentSession, canWriteConversation, paymentTransition, reviewPayment, sendDelivery, submitPayment, attachOrder } from "../src/lib/portal-workflow";
import { createOrder } from "../src/lib/orders";
import { approveAvailability } from "../src/lib/manual-workflow";
import { activeFriendship, assignSeller, recordFriendship, verifyFriendship } from "../src/lib/epic-workflow";
import { portalFixture } from "./portal.test";

function fixture() {
  const { s, o, p, c, admin } = portalFixture();
  const method = s.paymentMethods.find((item) => item.id === "payment-telebirr")!;
  method.verificationProvider = "VERIFY_ET";
  method.verificationBank = "telebirr";
  method.referenceNamespace = "TELEBIRR";
  method.verificationReceiverIdentifier = "0912345678";
  beginPaymentSession(s, o.id, p.id, method.id);
  const attempt = submitPayment(s, o.id, p.id, method.id, "DET8FJGUJ4");
  const receipt = {
    bank: "telebirr", status: "success", verified: true,
    amount: attempt.expectedAmountEtb, currency: "ETB",
    transactionNumber: attempt.transactionReference,
    timestamp: new Date(Date.parse(attempt.paymentStartedAt!) + 60000).toISOString(),
    settlementAccountMatch: {
      matched: true, ambiguous: false, matchConfidence: "high", bank: "telebirr",
      matchedSettlementAccount: "251912345678",
    },
  };
  return { s, o, p, c, admin, attempt, receipt };
}

describe("Verify.ET automatic safety checks", () => {
  it("enforces reference uniqueness in the database across case variants", () => {
    const db = new DatabaseSync(":memory:");
    try {
      db.exec("CREATE TABLE schema_migrations(version TEXT PRIMARY KEY)");
      migratePortal(db);
      const insert = db.prepare("INSERT INTO payment_verifications(id,data) VALUES(?,?)");
      insert.run("a", JSON.stringify({ id: "a", provider: "TELEBIRR", transactionReference: "DET8FJGUJ4" }));
      expect(() => insert.run("b", JSON.stringify({ id: "b", provider: "telebirr", transactionReference: "det8fjguj4" }))).toThrow(/UNIQUE/);
    } finally { db.close(); }
  });
  it("requires final Admin approval even for a valid, previously checked receipt", () => {
    const { s, o, c, admin, attempt, receipt } = fixture();
    expect(canWriteConversation(s, c)).toBe(false);
    expect(evaluateVerifyEt(attempt, { ...receipt, confirmationHistory: { confirmedBefore: true } }).status)
      .toBe("AUTO_VERIFIED_AWAITING_ADMIN");
    paymentTransition(s, attempt, "AUTO_VERIFIED_AWAITING_ADMIN", "provider", "AUTOMATIC", "Verified");
    expect(canWriteConversation(s, c)).toBe(true);
    expect(o.paymentStatus).toBe("PENDING");
    expect(() => sendDelivery(s, c.id, admin, {
      title: "Code", instructions: "Redeem", codeEncrypted: null, deliveryType: "GAME_CODE", clientMessageId: crypto.randomUUID(),
    })).toThrow(/Verify payment/);
    reviewPayment(s, attempt.id, admin, true, true, "Checked provider proof and statement");
    expect(o.paymentStatus).toBe("VERIFIED");
  });
  it("routes wrong amount, receiver, bank, time, currency and incomplete proof to review", () => {
    const { attempt, receipt } = fixture();
    expect(evaluateVerifyEt(attempt, { ...receipt, amount: attempt.expectedAmountEtb - 1 }).status).toBe("AMOUNT_MISMATCH");
    expect(evaluateVerifyEt(attempt, { ...receipt, amount: attempt.expectedAmountEtb + 1 }).status).toBe("AMOUNT_MISMATCH");
    expect(evaluateVerifyEt(attempt, { ...receipt, settlementAccountMatch: { ...receipt.settlementAccountMatch, matched: false } }).status).toBe("RECEIVER_MISMATCH");
    expect(evaluateVerifyEt(attempt, { ...receipt, settlementAccountMatch: { ...receipt.settlementAccountMatch, ambiguous: true } }).status).toBe("RECEIVER_MISMATCH");
    expect(evaluateVerifyEt(attempt, { ...receipt, settlementAccountMatch: undefined }).status).toBe("RECEIVER_MISMATCH");
    expect(evaluateVerifyEt(attempt, { ...receipt, settlementAccountMatch: { ...receipt.settlementAccountMatch, matchConfidence: "low" } }).status).toBe("RECEIVER_MISMATCH");
    expect(evaluateVerifyEt(attempt, { ...receipt, bank: "cbe" }).status).toBe("MANUAL_REVIEW");
    expect(evaluateVerifyEt(attempt, { ...receipt, currency: "USD" }).status).toBe("MANUAL_REVIEW");
    expect(evaluateVerifyEt(attempt, { ...receipt, currency: null }).status).toBe("AUTO_VERIFIED_AWAITING_ADMIN");
    expect(evaluateVerifyEt(attempt, { ...receipt, currency: undefined }).status).toBe("AUTO_VERIFIED_AWAITING_ADMIN");
    expect(evaluateVerifyEt(attempt, { ...receipt, timestamp: new Date(Date.parse(attempt.paymentStartedAt!) - 10 * 60000).toISOString() }).status).toBe("MANUAL_REVIEW");
    expect(evaluateVerifyEt(attempt, { ...receipt, timestamp: new Date(Date.parse(attempt.paymentExpiresAt!) + 1000).toISOString() }).status).toBe("MANUAL_REVIEW");
    expect(evaluateVerifyEt(attempt, { ...receipt, verified: false }).status).toBe("MANUAL_REVIEW");
    expect(evaluateVerifyEt(attempt, { ...receipt, transactionNumber: "OTHER" }).status).toBe("MANUAL_REVIEW");
  });
  it("rejects invalid or reused references before consuming provider credits", () => {
    const { s, o, p } = fixture();
    expect(() => submitPayment(s, o.id, p.id, "payment-telebirr", "bad reference with spaces")).toThrow(/valid/);
    const other = { ...o, id: crypto.randomUUID(), orderNumber: "YL-OTHER", idempotencyKey: crypto.randomUUID(), paymentStatus: "NOT_SUBMITTED" as const, paymentSession: undefined };
    s.orders.push(other);
    beginPaymentSession(s, other.id, p.id, "payment-telebirr");
    expect(() => submitPayment(s, other.id, p.id, "payment-telebirr", "det8fjguj4")).toThrow(/DUPLICATE_REFERENCE/);
  });
  it("rejects a closed order and cross-customer payment session", () => {
    const { s, o, p } = fixture();
    expect(() => beginPaymentSession(s, o.id, "another-customer", "payment-telebirr")).toThrow(/Forbidden/);
    o.status = "CANCELLED";
    expect(() => submitPayment(s, o.id, p.id, "payment-telebirr", "NEXT123")).toThrow(/cannot accept/);
  });
});

describe("Verify.ET adapter responses", () => {
  afterEach(() => { vi.unstubAllGlobals(); delete process.env.VERIFY_ET_API_KEY; });
  it.each([
    [202, "queued", { success: true, requestId: "req-1", data: [], links: { pollAfterMs: 1500 } }],
    [200, "completed", { success: true, requestId: "req-1", data: [{ bank: "telebirr", status: "success" }] }],
    [401, "unavailable", { success: false }],
    [402, "unavailable", { success: false }],
    [429, "unavailable", { success: false }],
    [503, "unavailable", { success: false }],
    [503, "queued", { success: false, requestId: "req-queued" }],
  ] as const)("handles HTTP %i as %s", async (code, kind, body) => {
    process.env.VERIFY_ET_API_KEY = "test-only-key";
    vi.stubGlobal("fetch", vi.fn().mockResolvedValue(new Response(JSON.stringify(body), { status: code })));
    const { attempt } = fixture();
    expect((await new VerifyEtPaymentVerificationProvider().verifyTransaction(attempt)).kind).toBe(kind);
  });
  it("treats network timeout as unavailable", async () => {
    process.env.VERIFY_ET_API_KEY = "test-only-key";
    vi.stubGlobal("fetch", vi.fn().mockRejectedValue(new Error("timeout")));
    const { attempt } = fixture();
    expect((await new VerifyEtPaymentVerificationProvider().verifyTransaction(attempt)).kind).toBe("unavailable");
  });
  it("polls an existing queued request without another verification submission", async () => {
    process.env.VERIFY_ET_API_KEY = "test-only-key";
    const fetchMock = vi.fn().mockResolvedValue(Response.json({ success: true, data: { processingStatus: "running", requestId: "req-1" } }));
    vi.stubGlobal("fetch", fetchMock);
    const { attempt } = fixture();
    attempt.providerRequestId = "req-1";
    expect((await new VerifyEtPaymentVerificationProvider().verifyTransaction(attempt)).kind).toBe("queued");
    expect(fetchMock.mock.calls[0][1].method).toBe("GET");
  });
  it("enables CBE verification and transmits the correct bank and settlement payload", async () => {
    process.env.VERIFY_ET_API_KEY = "test-only-key";
    const fetchMock = vi.fn().mockResolvedValue(Response.json({
      success: true,
      requestId: "req-cbe-1",
      data: [{ bank: "cbe", status: "success", verified: true }],
    }));
    vi.stubGlobal("fetch", fetchMock);
    const { attempt } = fixture();
    attempt.bank = "cbe";
    attempt.expectedReceiver = "1000123456789";
    const result = await new VerifyEtPaymentVerificationProvider().verifyTransaction(attempt);
    expect(result.kind).toBe("completed");
    const callBody = JSON.parse(fetchMock.mock.calls[0][1].body);
    expect(callBody.bank).toBe("cbe");
    expect(callBody.settlementAccount).toBe("1000123456789");
  });
  it("rejects unsupported banks immediately without calling Verify.ET API", async () => {
    process.env.VERIFY_ET_API_KEY = "test-only-key";
    const fetchMock = vi.fn();
    vi.stubGlobal("fetch", fetchMock);
    const { attempt } = fixture();
    attempt.bank = "awash";
    const result = await new VerifyEtPaymentVerificationProvider().verifyTransaction(attempt);
    expect(result.kind).toBe("unavailable");
    if (result.kind === "unavailable") {
      expect(result.reason).toBe("Unsupported Verify.ET bank configuration");
    }
    expect(fetchMock).not.toHaveBeenCalled();
  });
  it("evaluates a valid CBE receipt to AUTO_VERIFIED_AWAITING_ADMIN", () => {
    const { attempt, receipt } = fixture();
    attempt.bank = "cbe";
    attempt.expectedReceiver = "1000987654321";
    const cbeReceipt = {
      ...receipt,
      bank: "cbe",
      settlementAccountMatch: {
        matched: true,
        ambiguous: false,
        matchConfidence: "exact",
        bank: "cbe",
        matchedSettlementAccount: "1000987654321",
      },
    };
    expect(evaluateVerifyEt(attempt, cbeReceipt).status).toBe("AUTO_VERIFIED_AWAITING_ADMIN");
  });
});

describe("Verify.ET clock tolerance and time-window boundaries", () => {
  it("accepts transactions within 5-minute clock tolerance before payment start", () => {
    const { attempt, receipt } = fixture();
    const fourMinBefore = new Date(Date.parse(attempt.paymentStartedAt!) - 4 * 60000).toISOString();
    expect(evaluateVerifyEt(attempt, { ...receipt, timestamp: fourMinBefore }).status)
      .toBe("AUTO_VERIFIED_AWAITING_ADMIN");
  });

  it("sends transactions more than 5 minutes before payment start to manual review", () => {
    const { attempt, receipt } = fixture();
    const sixMinBefore = new Date(Date.parse(attempt.paymentStartedAt!) - 6 * 60000).toISOString();
    const decision = evaluateVerifyEt(attempt, { ...receipt, timestamp: sixMinBefore });
    expect(decision.status).toBe("MANUAL_REVIEW");
    expect(decision.reason).toContain("outside this payment session");
  });

  it("sends transactions after payment expiration to manual review", () => {
    const { attempt, receipt } = fixture();
    const afterExpiry = new Date(Date.parse(attempt.paymentExpiresAt!) + 1000).toISOString();
    const decision = evaluateVerifyEt(attempt, { ...receipt, timestamp: afterExpiry });
    expect(decision.status).toBe("MANUAL_REVIEW");
    expect(decision.reason).toContain("outside this payment session");
  });
});

describe("Verify.ET payment verification across all product types", () => {
  it.each([
    { type: "GAME" as const, productId: "game-1", deliveryType: "GAME_CODE" as const },
    { type: "FORTNITE_GIFT" as const, productId: "item-1", deliveryType: "FORTNITE_GIFT" as const },
    { type: "VBUCKS_SERVICE" as const, productId: "pkg-1", deliveryType: "VBUCKS_SERVICE" as const },
  ])("blocks fulfillment before Admin approval and unlocks delivery after for $type", ({ type, productId, deliveryType }) => {
    const { s, p, admin } = fixture();
    const method = s.paymentMethods.find((item) => item.id === "payment-telebirr")!;
    method.verificationProvider = "VERIFY_ET";
    method.verificationBank = "telebirr";
    method.verificationReceiverIdentifier = "0912345678";

    // Setup mock item if shop/package
    if (type === "FORTNITE_GIFT" && !s.shopItems.some((i) => i.id === productId)) {
      s.shopItems.push({
        id: productId, externalId: "v2://emote", name: "Test Emote", image: "/emote.png",
        type: "emote", rarity: "rare", category: "emote", section: "daily",
        vbucksAmount: 500, bundleDetails: "", isGiftable: true,
        createdAt: new Date().toISOString(), updatedAt: new Date().toISOString(),
      });
    }
    if (type === "VBUCKS_SERVICE" && !s.packages.some((i) => i.id === productId)) {
      s.packages.push({
        id: productId, name: "1000 V-Bucks", image: "/vb.png", vbucksAmount: 1000,
        etbPrice: 1000, description: "1000 V-Bucks package", isVisible: true, sortOrder: 1,
        createdAt: new Date().toISOString(), updatedAt: new Date().toISOString(),
      });
    }

    const order = createOrder(s, {
      orderType: type,
      productId,
      epicUsername: "EpicGamer",
      telegramUsername: "",
      acceptedPolicy: true,
      identityConfirmed: true,
      giftConfirmed: true,
      idempotencyKey: crypto.randomUUID(),
    }, "token");

    const conv = attachOrder(s, order, p);
    expect(order.paymentStatus).toBe("NOT_SUBMITTED");

    // Start payment session - price is snapshotted
    const session = beginPaymentSession(s, order.id, p.id, method.id);
    expect(session.amountEtb).toBe(order.etbTotal);

    // If source price changes now, snapshotted session remains fixed
    if (type === "VBUCKS_SERVICE") {
      s.packages.find((i) => i.id === productId)!.etbPrice = 9999;
    }
    expect(session.amountEtb).toBe(order.etbTotal);

    // Submit reference
    const attempt = submitPayment(s, order.id, p.id, method.id, "DET8FJ" + type.slice(0, 4));

    // Verify.ET evaluation succeeds
    const receipt = {
      bank: "telebirr", status: "success", verified: true,
      amount: attempt.expectedAmountEtb, currency: "ETB",
      transactionNumber: attempt.transactionReference,
      timestamp: new Date(Date.parse(attempt.paymentStartedAt!) + 60000).toISOString(),
      settlementAccountMatch: {
        matched: true, ambiguous: false, matchConfidence: "high", bank: "telebirr",
        matchedSettlementAccount: "251912345678",
      },
    };
    const decision = evaluateVerifyEt(attempt, receipt);
    expect(decision.status).toBe("AUTO_VERIFIED_AWAITING_ADMIN");

    // Transition to auto verified
    paymentTransition(s, attempt, decision.status, "provider", "AUTOMATIC", decision.reason);

    // Chat unlocks for customer/admin coordination
    expect(canWriteConversation(s, conv)).toBe(true);

    // Fulfillment gate: payment is NOT yet approved, delivery MUST fail
    expect(order.paymentStatus).toBe("PENDING");
    expect(() => sendDelivery(s, conv.id, admin, {
      title: "Delivery Title", instructions: "Instructions", codeEncrypted: null,
      deliveryType, clientMessageId: crypto.randomUUID(),
    })).toThrow(/Verify payment before sending a delivery/);

    // Approve availability if requirements require
    approveAvailability(s, order, s.staff[0], true, "Approved for testing");

    if (type === "FORTNITE_GIFT") {
      const seller = s.sellerAccounts[0] || { id: "seller-1", username: "YeneSeller", isEnabled: true, priority: 1, region: "GLOBAL" };
      if (!s.sellerAccounts.some((x) => x.id === seller.id)) s.sellerAccounts.push(seller);
      assignSeller(s, order, seller.id, admin.id, "Assignment for testing", true);
      const r = activeFriendship(s, order)!;
      recordFriendship(s, order, { sellerAccountId: seller.id, friendshipId: r.id, confirmed: true, sentAt: new Date(Date.now() - 50 * 3600000).toISOString() });
      verifyFriendship(s, order);
    }

    // Admin reviews and approves payment
    reviewPayment(s, attempt.id, admin, true, true, "Admin confirmed telebirr bank receipt");
    expect(order.paymentStatus).toBe("VERIFIED");
    expect(order.status).toBe("PAID");

    // Now delivery succeeds
    const delivery = sendDelivery(s, conv.id, admin, {
      title: "Delivery Title", instructions: "Instructions", codeEncrypted: null,
      deliveryType, clientMessageId: crypto.randomUUID(),
    });
    expect(delivery.id).toBeDefined();
    expect(delivery.deliveryType).toBe(deliveryType);
  });
});
