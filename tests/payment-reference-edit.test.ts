import { describe, expect, it } from "vitest";
import {
  beginPaymentSession,
  canWriteConversation,
  paymentTransition,
  submitPayment,
} from "../src/lib/portal-workflow";
import { canEditReference } from "../src/lib/payment-edit";
import { portalFixture } from "./portal.test";

function fixture() {
  const { s, o, p, c } = portalFixture();
  const method = s.paymentMethods.find((m) => m.id === "payment-telebirr")!;
  method.verificationProvider = "VERIFY_ET";
  method.verificationBank = "telebirr";
  method.referenceNamespace = "TELEBIRR";
  method.verificationReceiverIdentifier = "0912345678";
  beginPaymentSession(s, o.id, p.id, method.id);
  const first = submitPayment(s, o.id, p.id, method.id, "DET8FJGUJ4");
  return { s, o, p, c, method, first };
}
const reviewMessages = (s: ReturnType<typeof fixture>["s"], orderId: string) =>
  s.chatMessages.filter(
    (m) =>
      m.isSystemMessage &&
      s.conversations.find((c) => c.id === m.conversationId)?.orderId === orderId,
  );

describe("correcting a payment reference", () => {
  it("lists exactly the states that wait for a person", () => {
    for (const status of [
      "MANUAL_REVIEW",
      "AMOUNT_MISMATCH",
      "RECEIVER_MISMATCH",
      "PROVIDER_UNAVAILABLE",
      "DUPLICATE_REFERENCE",
    ] as const)
      expect(canEditReference(status)).toBe(true);
    for (const status of [
      "SUBMITTED",
      "VERIFYING",
      "AUTO_VERIFIED_AWAITING_ADMIN",
      "VERIFIED",
      "REJECTED",
      "FAILED",
    ] as const)
      expect(canEditReference(status)).toBe(false);
    expect(canEditReference(undefined)).toBe(false);
  });

  it("replaces a reference that is waiting for manual review", () => {
    const { s, o, p, method, first } = fixture();
    paymentTransition(s, first, "MANUAL_REVIEW", "provider", "AUTOMATIC", "Needs review");
    const fixed = submitPayment(s, o.id, p.id, method.id, "det8fjguj5");
    expect(fixed.id).not.toBe(first.id);
    expect(fixed.transactionReference).toBe("DET8FJGUJ5");
    expect(first.status).toBe("REJECTED");
    expect(
      s.paymentJobs.filter((j) => j.verificationId === first.id).every((j) => j.status === "DONE"),
    ).toBe(true);
    expect(
      s.paymentJobs.some((j) => j.verificationId === fixed.id && j.status === "QUEUED"),
    ).toBe(true);
    expect(o.paymentReference).toBe("DET8FJGUJ5");
    expect(o.paymentStatus).toBe("PENDING");
    expect(
      reviewMessages(s, o.id).some((m) => m.body.includes("DET8FJGUJ4") && m.body.includes("DET8FJGUJ5")),
    ).toBe(true);
    // The admin's list only holds the open record.
    expect(
      s.paymentVerifications.filter((v) => !["VERIFIED", "REJECTED"].includes(v.status)),
    ).toEqual([fixed]);
  });

  it("tells staff when the reference is corrected", () => {
    const { s, o, p, method, first } = fixture();
    paymentTransition(s, first, "MANUAL_REVIEW", "provider", "AUTOMATIC", "Needs review");
    submitPayment(s, o.id, p.id, method.id, "det8fjguj5");
    const note = s.notifications.find((n) => n.title === "Customer corrected the payment reference");
    expect(note?.audience).toBe("ADMIN");
    expect(note?.body).toContain("DET8FJGUJ4");
    expect(note?.body).toContain("DET8FJGUJ5");
  });

  it.each(["AMOUNT_MISMATCH", "RECEIVER_MISMATCH", "PROVIDER_UNAVAILABLE", "DUPLICATE_REFERENCE"] as const)(
    "also allows a correction after %s",
    (status) => {
      const { s, o, p, method, first } = fixture();
      paymentTransition(s, first, status, "provider", "AUTOMATIC", "Check it");
      expect(submitPayment(s, o.id, p.id, method.id, "NEWREF123").status).toBe("SUBMITTED");
    },
  );

  it("refuses while an automatic check is running", () => {
    const { s, o, p, method, first } = fixture();
    expect(first.status).toBe("SUBMITTED");
    expect(() => submitPayment(s, o.id, p.id, method.id, "NEWREF123")).toThrow(/already under review/);
    paymentTransition(s, first, "VERIFYING", "provider", "AUTOMATIC", "Checking");
    expect(() => submitPayment(s, o.id, p.id, method.id, "NEWREF123")).toThrow(/already under review/);
    expect(first.status).toBe("VERIFYING");
  });

  it("never changes a payment that was verified automatically or by an admin", () => {
    const auto = fixture();
    paymentTransition(auto.s, auto.first, "AUTO_VERIFIED_AWAITING_ADMIN", "provider", "AUTOMATIC", "ok");
    expect(() =>
      submitPayment(auto.s, auto.o.id, auto.p.id, auto.method.id, "NEWREF123"),
    ).toThrow(/already under review/);
    expect(auto.first.status).toBe("AUTO_VERIFIED_AWAITING_ADMIN");

    const done = fixture();
    paymentTransition(done.s, done.first, "VERIFIED", "admin", "MANUAL", "ok");
    expect(() =>
      submitPayment(done.s, done.o.id, done.p.id, done.method.id, "NEWREF123"),
    ).toThrow(/already verified/);
    expect(done.first.status).toBe("VERIFIED");
  });

  it("does not let a reference that belongs to another order be used as a correction", () => {
    const { s, o, p, method, first } = fixture();
    paymentTransition(s, first, "MANUAL_REVIEW", "provider", "AUTOMATIC", "Needs review");
    const other = {
      ...o,
      id: crypto.randomUUID(),
      orderNumber: "YL-OTHER",
      idempotencyKey: crypto.randomUUID(),
      paymentStatus: "NOT_SUBMITTED" as const,
      paymentSession: undefined,
    };
    s.orders.push(other);
    beginPaymentSession(s, other.id, p.id, method.id);
    submitPayment(s, other.id, p.id, method.id, "OTHERREF99");
    expect(() => submitPayment(s, o.id, p.id, method.id, "OTHERREF99")).toThrow(/DUPLICATE_REFERENCE/);
    expect(first.status).toBe("MANUAL_REVIEW");
  });

  it("does not silently keep the newer reference when an old one is typed again", () => {
    const { s, o, p, method, first } = fixture();
    paymentTransition(s, first, "MANUAL_REVIEW", "provider", "AUTOMATIC", "Needs review");
    const second = submitPayment(s, o.id, p.id, method.id, "SECONDREF1");
    paymentTransition(s, second, "MANUAL_REVIEW", "provider", "AUTOMATIC", "Needs review");
    expect(() => submitPayment(s, o.id, p.id, method.id, "DET8FJGUJ4")).toThrow(/replaced it/);
    expect(second.status).toBe("MANUAL_REVIEW");
  });

  it("submitting the same reference again changes nothing", () => {
    const { s, o, p, method, first } = fixture();
    paymentTransition(s, first, "MANUAL_REVIEW", "provider", "AUTOMATIC", "Needs review");
    expect(submitPayment(s, o.id, p.id, method.id, "det8fjguj4")).toBe(first);
    expect(first.status).toBe("MANUAL_REVIEW");
  });

  it("keeps the order chat open for the screenshot while the payment waits for a person", () => {
    const { s, c, first } = fixture();
    paymentTransition(s, first, "MANUAL_REVIEW", "provider", "AUTOMATIC", "Needs review");
    expect(canWriteConversation(s, c)).toBe(true);
  });

  it("only the customer who entered the reference can correct it", () => {
    const { s, o, method, first } = fixture();
    paymentTransition(s, first, "MANUAL_REVIEW", "provider", "AUTOMATIC", "Needs review");
    expect(() => submitPayment(s, o.id, "another-customer", method.id, "NEWREF123")).toThrow();
    expect(first.status).toBe("MANUAL_REVIEW");
  });
});
