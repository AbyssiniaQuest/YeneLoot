import type { VerificationStatus } from "./portal-types";

/**
 * A customer may correct a mistyped transaction reference only while it is
 * still waiting for a person. Never once the payment is verified or was
 * verified automatically (awaiting the admin's final approval), and never while
 * an automatic check is running.
 */
export const EDITABLE_REFERENCE_STATUSES: readonly VerificationStatus[] = [
  "MANUAL_REVIEW",
  "AMOUNT_MISMATCH",
  "RECEIVER_MISMATCH",
  "PROVIDER_UNAVAILABLE",
  "DUPLICATE_REFERENCE",
];

export function canEditReference(status: VerificationStatus | undefined | null) {
  return !!status && EDITABLE_REFERENCE_STATUSES.includes(status);
}
