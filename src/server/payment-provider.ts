import "server-only";
import { randomUUID } from "node:crypto";
import { z } from "zod";
import type {
  PaymentVerification,
  VerificationStatus,
} from "@/lib/portal-types";
import {
  normalizeReference,
  paymentTransition,
  notifyPortal,
} from "@/lib/portal-workflow";
import { mutateState } from "./repository";
import { VerifyEtPaymentVerificationProvider } from "./verify-et-provider";
import { evaluateVerifyEt, safeConfirmationHistory } from "@/lib/verify-et";
import { autoApprovalBlocker } from "@/lib/auto-approve";
export const transactionDetailsSchema = z
  .object({
    reference: z.string().max(100),
    transactionId: z.string().min(1).max(100),
    status: z.enum(["SUCCESS", "PENDING", "FAILED", "REVERSED", "NOT_FOUND"]),
    amount: z.number().nonnegative(),
    currency: z.string().max(8),
    receiver: z.string().max(150),
    occurredAt: z.iso.datetime({ offset: true }),
  })
  .strict();
export type TransactionDetails = z.infer<typeof transactionDetailsSchema>;
export interface PaymentVerificationProvider {
  verifyTransaction(
    payment: PaymentVerification,
  ): Promise<TransactionDetails | null>;
  getTransactionDetails(
    payment: PaymentVerification,
  ): Promise<TransactionDetails | null>;
  matchReceiver(expected: string, actual: string): boolean;
  matchAmount(expected: number, actual: number): boolean;
  getTransactionStatus(details: TransactionDetails): string;
}
export class ManualPaymentVerificationProvider implements PaymentVerificationProvider {
  async verifyTransaction(
    payment: PaymentVerification,
  ): Promise<TransactionDetails | null> {
    return this.getTransactionDetails(payment);
  }
  async getTransactionDetails(
    payment: PaymentVerification,
  ): Promise<TransactionDetails | null> {
    void payment;
    return null;
  }
  matchReceiver(expected: string, actual: string) {
    return (
      expected.replace(/[\s+-]/g, "").toLowerCase() ===
      actual.replace(/[\s+-]/g, "").toLowerCase()
    );
  }
  matchAmount(expected: number, actual: number) {
    return Math.round(expected * 100) === Math.round(actual * 100);
  }
  getTransactionStatus(details: TransactionDetails) {
    return details.status;
  }
}
// Adapter contract is deliberately provider-neutral; no bank or merchant access is implied.
export class EthiopianTransactionVerificationProvider extends ManualPaymentVerificationProvider {
  async verifyTransaction(
    payment: PaymentVerification,
  ): Promise<TransactionDetails | null> {
    return this.getTransactionDetails(payment);
  }
  async getTransactionDetails(
    payment: PaymentVerification,
  ): Promise<TransactionDetails | null> {
    const endpoint = process.env.PAYMENT_VERIFICATION_URL,
      apiKey = process.env.PAYMENT_VERIFICATION_API_KEY;
    if (!endpoint || !apiKey || new URL(endpoint).protocol !== "https:")
      throw new Error("Provider unavailable");
    const response = await fetch(endpoint, {
      method: "POST",
      headers: {
        Authorization: `Bearer ${apiKey}`,
        "Content-Type": "application/json",
        "Idempotency-Key": payment.id,
      },
      body: JSON.stringify({
        provider: payment.provider,
        transactionReference: payment.transactionReference,
      }),
      signal: AbortSignal.timeout(8000),
      cache: "no-store",
      redirect: "error",
    });
    if (!response.ok) throw new Error("Provider unavailable");
    const body = await response.text();
    if (body.length > 20000) throw new Error("Invalid provider response");
    return transactionDetailsSchema.parse(JSON.parse(body));
  }
}
export function evaluateTransaction(
  payment: PaymentVerification,
  details: TransactionDetails,
  now = new Date(),
): { status: VerificationStatus; reason: string } {
  const matcher = new ManualPaymentVerificationProvider();
  if (
    normalizeReference(details.reference) !== payment.transactionReference ||
    details.status === "NOT_FOUND"
  )
    return {
      status: "FAILED",
      reason: "Transaction not found for this reference",
    };
  if (details.status !== "SUCCESS")
    return {
      status: "MANUAL_REVIEW",
      reason: "Transaction is not confirmed successful or has been reversed",
    };
  if (details.currency.toUpperCase() !== "ETB")
    return {
      status: "MANUAL_REVIEW",
      reason: "Transaction currency is not ETB",
    };
  if (!matcher.matchReceiver(payment.expectedReceiver, details.receiver))
    return {
      status: "RECEIVER_MISMATCH",
      reason:
        "Payment receiver does not match the configured receiving account",
    };
  if (!matcher.matchAmount(payment.expectedAmountEtb, details.amount))
    return {
      status: "AMOUNT_MISMATCH",
      reason: "Payment amount does not match the exact order total",
    };
  if (
    Date.parse(details.occurredAt) <
      Date.parse(payment.createdAt) - 24 * 3600000 ||
    Date.parse(details.occurredAt) > now.getTime() + 300000
  )
    return {
      status: "MANUAL_REVIEW",
      reason: "Transaction time requires manual review",
    };
  return {
    status: "VERIFIED",
    reason:
      "Provider confirmed reference, success, currency, receiver, amount and transaction time",
  };
}
export async function processVerification(verificationId?: string) {
  const claim = await mutateState((s) => {
    const now = new Date(),
      job = s.paymentJobs.find(
        (j) =>
          (!verificationId || j.verificationId === verificationId) &&
          j.status !== "DONE" &&
          Date.parse(j.nextAttemptAt) <= now.getTime() &&
          (!j.leaseUntil || Date.parse(j.leaseUntil) <= now.getTime()),
      );
    if (!job) return null;
    const payment = s.paymentVerifications.find(
      (p) => p.id === job.verificationId,
    )!;
    if (["VERIFIED", "REJECTED", "AUTO_VERIFIED_AWAITING_ADMIN"].includes(payment.status)) {
      job.status = "DONE";
      return null;
    }
    job.status = "RUNNING";
    job.attempts++;
    job.leaseToken = randomUUID();
    job.leaseUntil = new Date(now.getTime() + 30000).toISOString();
    job.updatedAt = now.toISOString();
    paymentTransition(
      s,
      payment,
      "VERIFYING",
      "provider",
      "AUTOMATIC",
      "Verification attempt started",
    );
    return { job: structuredClone(job), payment: structuredClone(payment) };
    // Payment jobs only touch payments, orders and conversations, never games
    // or prices, so the games catalog is not loaded for this write.
  }, { gameIds: [] });
  if (!claim) return false;
  if (claim.payment.adapter === "VERIFY_ET") {
    const provider = new VerifyEtPaymentVerificationProvider();
    let outcome: Awaited<ReturnType<typeof provider.verifyTransaction>>;
    try { outcome = await provider.verifyTransaction(claim.payment); }
    catch { outcome = { kind: "unavailable", retryAfterMs: 30000, reason: "Verify.ET response unavailable" }; }
    await mutateState((s) => {
      const job = s.paymentJobs.find((j) => j.id === claim.job.id)!;
      const payment = s.paymentVerifications.find((p) => p.id === claim.payment.id)!;
      if (job.leaseToken !== claim.job.leaseToken || ["VERIFIED", "REJECTED", "AUTO_VERIFIED_AWAITING_ADMIN"].includes(payment.status)) return;
      const now = new Date().toISOString();
      if (outcome.kind === "queued") {
        payment.providerRequestId = outcome.requestId;
        payment.processingStatus = "queued";
        job.status = job.attempts < 8 ? "QUEUED" : "DONE";
        job.nextAttemptAt = new Date(Date.now() + outcome.retryAfterMs).toISOString();
        if (job.status === "DONE") paymentTransition(s, payment, "MANUAL_REVIEW", "provider", "AUTOMATIC", "Provider did not return a complete result within the retry limit");
      } else if (outcome.kind === "unavailable") {
        job.status = outcome.retryAfterMs > 0 && job.attempts < 3 ? "QUEUED" : "DONE";
        job.nextAttemptAt = new Date(Date.now() + outcome.retryAfterMs).toISOString();
        if (job.status === "DONE") paymentTransition(s, payment, "PROVIDER_UNAVAILABLE", "provider", "AUTOMATIC", outcome.reason);
      } else {
        payment.providerRequestId = outcome.requestId;
        payment.processingStatus = "completed";
        const receipt = outcome.receipt;
        let decision = receipt ? evaluateVerifyEt(payment, receipt) : { status: "MANUAL_REVIEW" as VerificationStatus, reason: "Verify.ET completed without full receipt details" };
        if (receipt) {
          payment.verifiedAmountEtb = typeof receipt.amount === "number" && Number.isFinite(receipt.amount) ? receipt.amount : typeof receipt.amount === "string" && /^\d+(?:\.\d{1,2})?$/.test(receipt.amount) ? Number(receipt.amount) : null;
          payment.currency = typeof receipt.currency === "string" ? receipt.currency : null;
          payment.senderName = typeof receipt.senderName === "string" ? receipt.senderName.slice(0, 150) : null;
          payment.receiverName = typeof receipt.receiverName === "string" ? receipt.receiverName.slice(0, 150) : null;
          payment.receiverIdentifierMasked = typeof receipt.receiverAccount === "string" ? receipt.receiverAccount.slice(0, 50) : null;
          payment.transactionTimestamp = typeof receipt.timestamp === "string" ? receipt.timestamp : null;
          const match = receipt.settlementAccountMatch && typeof receipt.settlementAccountMatch === "object" ? receipt.settlementAccountMatch as Record<string, unknown> : null;
          payment.settlementMatched = match?.matched === true;
          payment.settlementAmbiguous = match?.ambiguous === true;
          payment.settlementConfidence = typeof match?.matchConfidence === "string" ? match.matchConfidence : null;
          payment.settlementReason = typeof match?.reason === "string" ? match.reason : null;
          payment.confirmationHistory = safeConfirmationHistory(receipt.confirmationHistory);
        }
        if (decision.status === "AUTO_VERIFIED_AWAITING_ADMIN" && payment.orderIds.some((id) => ["CANCELLED", "FAILED", "REFUNDED"].includes(s.orders.find((o) => o.id === id)?.status || "FAILED")))
          decision = { status: "MANUAL_REVIEW", reason: "Order closed during verification" };
        // Optional owner setting (off by default): an exact Verify.ET match within
        // the owner's limit is approved without a person.
        const matchedExactly = decision.status === "AUTO_VERIFIED_AWAITING_ADMIN";
        const approveAutomatically = autoApprovalBlocker(s, payment, decision.status) === null;
        if (approveAutomatically)
          decision = {
            status: "VERIFIED" as VerificationStatus,
            reason: `Automatically approved: Verify.ET matched the exact amount and receiving account${Number(s.settings.autoApprovePaymentLimitEtb) > 0 ? ` (limit ${s.settings.autoApprovePaymentLimitEtb} ETB)` : ""}`,
          };
        paymentTransition(s, payment, decision.status, "provider", "AUTOMATIC", decision.reason);
        if (matchedExactly) payment.autoVerifiedAt = now;
        job.status = "DONE";
      }
      job.leaseUntil = null;
      job.leaseToken = null;
      job.updatedAt = now;
      if (["MANUAL_REVIEW", "AMOUNT_MISMATCH", "RECEIVER_MISMATCH", "PROVIDER_UNAVAILABLE", "DUPLICATE_REFERENCE"].includes(payment.status)) {
        const c = s.conversations.find((c) => c.orderId === payment.orderId);
        if (c) {
          const order = s.orders.find((o) => o.id === payment.orderId);
          const orderNum = order?.orderNumber || payment.orderId;
          const alert = payment.status === "AMOUNT_MISMATCH"
            ? `Order ${orderNum} payment amount mismatch. Final Admin review required.`
            : payment.status === "RECEIVER_MISMATCH"
              ? `Order ${orderNum} payment receiver mismatch. Final Admin review required.`
              : payment.status === "DUPLICATE_REFERENCE"
                ? `Order ${orderNum} duplicate payment reference. Final Admin review required.`
                : payment.status === "PROVIDER_UNAVAILABLE"
                  ? `Order ${orderNum} payment provider unavailable. Final Admin review required.`
                  : `Order ${orderNum} payment requires manual review: ${payment.failureReason || "Review required"}.`;
          notifyPortal(s, c, "ADMIN", alert, "PAYMENT");
        }
      }
    }, { gameIds: [] });
    return true;
  }
  let details: TransactionDetails | null = null,
    unavailable = false;
  try {
    details = await (
      claim.payment.adapter === "HTTP"
        ? new EthiopianTransactionVerificationProvider()
        : new ManualPaymentVerificationProvider()
    ).verifyTransaction(claim.payment);
  } catch {
    unavailable = true;
  }
  await mutateState((s) => {
    const job = s.paymentJobs.find((j) => j.id === claim.job.id)!,
      payment = s.paymentVerifications.find((p) => p.id === claim.payment.id)!;
    if (
      job.leaseToken !== claim.job.leaseToken ||
      ["VERIFIED", "REJECTED"].includes(payment.status)
    )
      return;
    let result: { status: VerificationStatus; reason: string } = unavailable
      ? {
          status: "PROVIDER_UNAVAILABLE",
          reason:
            "Automatic verification is unavailable. Your reference is saved for staff review.",
        }
      : details
        ? evaluateTransaction(payment, details)
        : {
            status: "MANUAL_REVIEW",
            reason:
              "YeneLoot staff will verify the transaction with the receiving account.",
          };
    if (details) {
      payment.verifiedAmountEtb = details.amount;
      payment.currency = details.currency;
      payment.receiverIdentifierMasked = "••••" + details.receiver.slice(-4);
      if (
        s.paymentVerifications.some(
          (v) =>
            v.id !== payment.id &&
            v.provider === payment.provider &&
            v.providerTransactionId === details.transactionId,
        )
      )
        result = {
          status: "DUPLICATE_REFERENCE",
          reason:
            "This provider transaction is already attached to another order",
        };
      else payment.providerTransactionId = details.transactionId;
      payment.rawProviderReferenceSafeJson = {
        status: details.status,
        occurredAt: details.occurredAt,
      };
    }
    if (result.status === "VERIFIED")
      result = { status: "AUTO_VERIFIED_AWAITING_ADMIN", reason: "Automatically verified; final Admin approval required" };
    if (
      result.status === "AUTO_VERIFIED_AWAITING_ADMIN" &&
      payment.orderIds.some((id) =>
        ["CANCELLED", "REFUNDED", "FAILED"].includes(
          s.orders.find((o) => o.id === id)?.status || "FAILED",
        ),
      )
    )
      result = {
        status: "MANUAL_REVIEW",
        reason:
          "The order closed while verification was in progress; staff must review the received payment",
      };
    paymentTransition(
      s,
      payment,
      result.status,
      "provider",
      "AUTOMATIC",
      result.reason,
    );
    job.status = unavailable && job.attempts < 3 ? "QUEUED" : "DONE";
    job.nextAttemptAt = new Date(
      Date.now() + 30000 * 2 ** job.attempts,
    ).toISOString();
    job.leaseUntil = null;
    job.leaseToken = null;
    job.updatedAt = new Date().toISOString();
    if (result.status !== "AUTO_VERIFIED_AWAITING_ADMIN") {
      const c = s.conversations.find((c) => c.orderId === payment.orderId);
      if (c)
        notifyPortal(s, c, "ADMIN", "Payment needs manual review", "PAYMENT");
    }
  }, { gameIds: [] });
  return true;
}
