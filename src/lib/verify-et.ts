import type { PaymentVerification, VerificationStatus } from "./portal-types";
import { normalizeReference } from "./portal-workflow";

export type VerifyEtReceipt = {
  bank?: unknown;
  status?: unknown;
  verified?: unknown;
  amount?: unknown;
  currency?: unknown;
  senderName?: unknown;
  receiverName?: unknown;
  receiverAccount?: unknown;
  transactionNumber?: unknown;
  referenceNumber?: unknown;
  reference?: unknown;
  timestamp?: unknown;
  confirmationHistory?: unknown;
  settlementAccountMatch?: unknown;
};
export type VerifyEtDecision = { status: VerificationStatus; reason: string };
const review = (reason: string): VerifyEtDecision => ({ status: "MANUAL_REVIEW", reason });
const cents = (value: unknown): bigint | null => {
  const text = typeof value === "number" && Number.isFinite(value) ? String(value) : value;
  if (typeof text !== "string" || !/^\d+(?:\.\d{1,2})?$/.test(text)) return null;
  const [birr, fraction = ""] = text.split(".");
  return BigInt(birr) * 100n + BigInt((fraction + "00").slice(0, 2));
};
const normalizeReceiverAccount = (value: string, bank?: string | null) => {
  const digits = value.replace(/\D/g, "");
  if (bank === "telebirr") {
    return digits.startsWith("251") ? digits.slice(3) : digits.startsWith("0") ? digits.slice(1) : digits;
  }
  return digits || value.trim().toLowerCase();
};
const object = (value: unknown): Record<string, unknown> | null =>
  value && typeof value === "object" && !Array.isArray(value) ? value as Record<string, unknown> : null;

export function evaluateVerifyEt(payment: PaymentVerification, receipt: VerifyEtReceipt): VerifyEtDecision {
  if (receipt.verified !== true || receipt.status !== "success")
    return review("Provider did not confirm a successful transaction");
  if (!receipt.bank || !payment.bank || String(receipt.bank).toLowerCase() !== payment.bank.toLowerCase())
    return review("Bank or wallet does not match this payment method");
  const reference = receipt.transactionNumber ?? receipt.referenceNumber ?? receipt.reference;
  if (typeof reference !== "string" || normalizeReference(reference) !== payment.transactionReference)
    return review("Provider reference does not match the submitted transaction");
  if (receipt.currency && String(receipt.currency).trim().toUpperCase() !== "ETB")
    return review("Transaction currency requires review");
  const actual = cents(receipt.amount), expected = cents(payment.expectedAmountEtb);
  if (actual === null || expected === null) return review("Transaction amount is missing or malformed");
  if (actual !== expected) return { status: "AMOUNT_MISMATCH", reason: "Transaction amount differs from the order snapshot" };
  const match = object(receipt.settlementAccountMatch);
  if (!match || match.matched !== true || match.ambiguous !== false ||
    !["high", "exact"].includes(String(match.matchConfidence)) ||
    String(match.bank || "").toLowerCase() !== payment.bank.toLowerCase() ||
    typeof match.matchedSettlementAccount !== "string" ||
    normalizeReceiverAccount(match.matchedSettlementAccount, payment.bank) !==
      normalizeReceiverAccount(payment.expectedReceiver, payment.bank))
    return { status: "RECEIVER_MISMATCH", reason: "Receiving account could not be confirmed unambiguously" };
  const when = typeof receipt.timestamp === "string" && /(?:Z|[+-]\d{2}:\d{2})$/i.test(receipt.timestamp)
    ? Date.parse(receipt.timestamp) : NaN;
  const started = Date.parse(payment.paymentStartedAt || payment.createdAt);
  const expires = Date.parse(payment.paymentExpiresAt || payment.createdAt);
  if (!Number.isFinite(when) || !Number.isFinite(started) || !Number.isFinite(expires))
    return review("Transaction time is unavailable");
  if (when < started - 5 * 60000 || when > expires || when > Date.now() + 5 * 60000)
    return review("Transaction time is outside this payment session");
  return { status: "AUTO_VERIFIED_AWAITING_ADMIN", reason: "Verified by Verify.ET; final Admin approval required" };
}

export function safeConfirmationHistory(value: unknown) {
  const source = object(value);
  if (!source) return null;
  return Object.fromEntries(
    ["scope", "isFirstConfirmation", "confirmedBefore", "firstConfirmedAt", "lastConfirmedAt", "confirmationCount"]
      .filter((key) => ["string", "number", "boolean"].includes(typeof source[key]))
      .map((key) => [key, source[key] as string | number | boolean]),
  );
}
