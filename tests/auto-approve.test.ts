import { describe, expect, it } from "vitest";
import { beginPaymentSession, paymentTransition, submitPayment } from "../src/lib/portal-workflow";
import { autoApprovalBlocker } from "../src/lib/auto-approve";
import { portalFixture } from "./portal.test";

function fixture() {
  const { s, o, p } = portalFixture();
  const method = s.paymentMethods.find((m) => m.id === "payment-telebirr")!;
  method.verificationProvider = "VERIFY_ET";
  method.verificationBank = "telebirr";
  method.referenceNamespace = "TELEBIRR";
  method.verificationReceiverIdentifier = "0912345678";
  beginPaymentSession(s, o.id, p.id, method.id);
  const payment = submitPayment(s, o.id, p.id, method.id, "DET8FJGUJ4");
  payment.verifiedAmountEtb = payment.expectedAmountEtb;
  return { s, o, payment };
}
const MATCH = "AUTO_VERIFIED_AWAITING_ADMIN";

describe("automatic approval (owner setting)", () => {
  it("approves exact match by default when no limit is configured", () => {
    const { s, payment } = fixture();
    expect(s.settings.autoApprovePaymentLimitEtb ?? 0).toBe(0);
    expect(autoApprovalBlocker(s, payment, MATCH)).toBeNull();
  });

  it("approves an exact Verify.ET match within the limit", () => {
    const { s, payment } = fixture();
    s.settings.autoApprovePaymentLimitEtb = Math.ceil(payment.expectedAmountEtb) + 100;
    expect(autoApprovalBlocker(s, payment, MATCH)).toBeNull();
  });

  it("never approves anything that was not an exact match", () => {
    const { s, payment } = fixture();
    s.settings.autoApprovePaymentLimitEtb = 1_000_000;
    for (const status of ["MANUAL_REVIEW", "AMOUNT_MISMATCH", "RECEIVER_MISMATCH", "PROVIDER_UNAVAILABLE"])
      expect(autoApprovalBlocker(s, payment, status)).not.toBeNull();
  });

  it("waits for a person above the limit, on a different amount, or a reused reference", () => {
    const { s, payment } = fixture();
    s.settings.autoApprovePaymentLimitEtb = Math.max(1, Math.floor(payment.expectedAmountEtb) - 1);
    expect(autoApprovalBlocker(s, payment, MATCH)).toMatch(/above/);
    s.settings.autoApprovePaymentLimitEtb = 1_000_000;
    payment.verifiedAmountEtb = payment.expectedAmountEtb + 1;
    expect(autoApprovalBlocker(s, payment, MATCH)).toMatch(/differs/);
    payment.verifiedAmountEtb = payment.expectedAmountEtb;
    s.paymentVerifications.push({ ...payment, id: "other", status: "VERIFIED" });
    expect(autoApprovalBlocker(s, payment, MATCH)).toMatch(/another payment/);
  });

  it("waits when an order is closed", () => {
    const { s, o, payment } = fixture();
    s.settings.autoApprovePaymentLimitEtb = 1_000_000;
    o.status = "CANCELLED";
    expect(autoApprovalBlocker(s, payment, MATCH)).toMatch(/closed/);
  });

  it("an automatic approval marks the order paid, like a staff approval", () => {
    const { s, o, payment } = fixture();
    paymentTransition(s, payment, "VERIFIED", "provider", "AUTOMATIC", "Automatically approved");
    expect(payment.status).toBe("VERIFIED");
    expect(o.paymentStatus).toBe("VERIFIED");
    expect(s.paymentHistory.at(-1)?.method).toBe("AUTOMATIC");
  });
});
