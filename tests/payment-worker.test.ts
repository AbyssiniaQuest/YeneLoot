import { afterEach, describe, it, expect, vi } from "vitest";
import { createSeed } from "../src/lib/seed";
import { createOrder } from "../src/lib/orders";
import { submitPayment, reviewPayment } from "../src/lib/portal-workflow";
import type { State } from "../src/lib/types";
const holder = vi.hoisted(() => ({ state: null as State | null }));
vi.mock("../src/server/repository", () => ({
  mutateState: async (action: (s: State) => unknown) => action(holder.state!),
}));
import { processVerification } from "../src/server/payment-provider";
function setup() {
  const s = createSeed();
  holder.state = s;
  s.paymentMethods[0].verificationProvider = "HTTP";
  s.paymentMethods[0].accountIdentifier = "receiver-123";
  const o = createOrder(
    s,
    {
      orderType: "GAME",
      productId: "game-1",
      epicUsername: "WorkerQA",
      telegramUsername: "",
      identityConfirmed: true,
      giftConfirmed: true,
      acceptedPolicy: true,
      idempotencyKey: crypto.randomUUID(),
    },
    "token",
  );
  o.customerId = "worker-customer";
  const payment = submitPayment(
    s,
    o.id,
    o.customerId,
    "payment-telebirr",
    "WORKER-123",
  );
  vi.stubEnv(
    "PAYMENT_VERIFICATION_URL",
    "https://provider.example.test/verify",
  );
  vi.stubEnv("PAYMENT_VERIFICATION_API_KEY", "test-only");
  return { s, o, payment };
}
afterEach(() => {
  vi.unstubAllEnvs();
  vi.unstubAllGlobals();
});
describe("Payment worker leases and outages", () => {
  it.each([
    ["NOT_FOUND", { status: "NOT_FOUND" }, "FAILED"],
    ["wrong amount", { amount: 1 }, "AMOUNT_MISMATCH"],
    ["wrong receiver", { receiver: "wrong-account" }, "RECEIVER_MISMATCH"],
  ])(
    "keeps %s transactions unpaid and allows documented rejection",
    async (_name, overrides, expected) => {
      const { s, o, payment } = setup();
      vi.stubGlobal(
        "fetch",
        vi.fn().mockResolvedValue(
          Response.json({
            reference: payment.transactionReference,
            transactionId: "qa-bank-transaction",
            status: "SUCCESS",
            amount: payment.expectedAmountEtb,
            currency: "ETB",
            receiver: payment.expectedReceiver,
            occurredAt: new Date().toISOString(),
            ...(overrides as Record<string, unknown>),
          }),
        ),
      );
      await processVerification(payment.id);
      expect(payment.status).toBe(expected);
      expect(o.paymentStatus).not.toBe("VERIFIED");
      reviewPayment(
        s,
        payment.id,
        { kind: "ADMIN", id: s.staff[0].id, role: s.staff[0].role },
        false,
        true,
        "QA rejected after reviewing receiver statement",
      );
      expect(payment.status).toBe("REJECTED");
      expect(o.paymentStatus).not.toBe("VERIFIED");
      expect(
        s.paymentHistory.filter((h) => h.verificationId === payment.id).length,
      ).toBeGreaterThan(2);
    },
  );
  it("leaves an outage unpaid, schedules bounded retries, and preserves manual review", async () => {
    const { s, o, payment } = setup();
    vi.stubGlobal("fetch", vi.fn().mockRejectedValue(new Error("timeout")));
    await processVerification(payment.id);
    expect(payment.status).toBe("PROVIDER_UNAVAILABLE");
    expect(o.paymentStatus).toBe("PENDING");
    expect(s.paymentJobs[0].status).toBe("QUEUED");
    for (let i = 0; i < 2; i++) {
      s.paymentJobs[0].nextAttemptAt = new Date(0).toISOString();
      await processVerification(payment.id);
    }
    expect(s.paymentJobs[0].attempts).toBe(3);
    expect(s.paymentJobs[0].status).toBe("DONE");
    reviewPayment(
      s,
      payment.id,
      { kind: "ADMIN", id: s.staff[0].id, role: s.staff[0].role },
      true,
      true,
      "Verified in receiver statement",
    );
    expect(o.paymentStatus).toBe("VERIFIED");
  });
  it("leases a job once under concurrent invocations", async () => {
    const { payment } = setup();
    let finish!: (response: Response) => void;
    const fetchMock = vi.fn(
      () =>
        new Promise<Response>((resolve) => {
          finish = resolve;
        }),
    );
    vi.stubGlobal("fetch", fetchMock);
    const first = processVerification(payment.id);
    await Promise.resolve();
    await processVerification(payment.id);
    expect(fetchMock).toHaveBeenCalledTimes(1);
    finish(
      Response.json({
        reference: payment.transactionReference,
        transactionId: "bank-one",
        status: "SUCCESS",
        amount: payment.expectedAmountEtb,
        currency: "ETB",
        receiver: payment.expectedReceiver,
        occurredAt: new Date().toISOString(),
      }),
    );
    await first;
    expect(payment.status).toBe("AUTO_VERIFIED_AWAITING_ADMIN");
  });
  it("does not let a late provider response overwrite an admin rejection", async () => {
    const { s, o, payment } = setup();
    let finish!: (response: Response) => void;
    vi.stubGlobal(
      "fetch",
      vi.fn(
        () =>
          new Promise<Response>((resolve) => {
            finish = resolve;
          }),
      ),
    );
    const pending = processVerification(payment.id);
    await Promise.resolve();
    reviewPayment(
      s,
      payment.id,
      { kind: "ADMIN", id: s.staff[0].id, role: s.staff[0].role },
      false,
      true,
      "Receiver statement checked; reference invalid",
    );
    finish(
      Response.json({
        reference: payment.transactionReference,
        transactionId: "bank-late",
        status: "SUCCESS",
        amount: payment.expectedAmountEtb,
        currency: "ETB",
        receiver: payment.expectedReceiver,
        occurredAt: new Date().toISOString(),
      }),
    );
    await pending;
    expect(payment.status).toBe("REJECTED");
    expect(o.paymentStatus).toBe("REJECTED");
    expect(payment.failureReason).not.toContain("Receiver statement checked");
  });
});
