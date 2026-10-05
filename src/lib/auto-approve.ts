import type { State } from "./types";
import type { PaymentVerification } from "./portal-types";
import { giftOrderHealth } from "./gift-schedule";

/**
 * Optional shortcut the owner can switch on: a payment that Verify.ET matched
 * exactly (amount, receiving account, time window) and that is within the
 * owner's limit is approved without a person. It is OFF unless
 * `autoApprovePaymentLimitEtb` is above zero.
 *
 * Returns null when the payment may be approved automatically, otherwise the
 * reason it must wait for a person. Anything unusual always waits.
 */
export function autoApprovalBlocker(
  s: State,
  payment: PaymentVerification,
  decisionStatus: string,
  now = new Date(),
): string | null {
  const limit = Number(s.settings.autoApprovePaymentLimitEtb) || 0;
  if (limit <= 0) return "Automatic approval is off";
  if (decisionStatus !== "AUTO_VERIFIED_AWAITING_ADMIN")
    return "Verify.ET did not match this payment exactly";
  if (payment.adapter !== "VERIFY_ET") return "Not a Verify.ET payment";
  if (!(payment.expectedAmountEtb > 0) || payment.expectedAmountEtb > limit)
    return "Amount is above the automatic approval limit";
  if (
    payment.verifiedAmountEtb === null ||
    Math.round(payment.verifiedAmountEtb * 100) !==
      Math.round(payment.expectedAmountEtb * 100)
  )
    return "Verified amount differs from the order total";
  const reused = s.paymentVerifications.some(
    (v) =>
      v.id !== payment.id &&
      v.transactionReference === payment.transactionReference &&
      v.status !== "REJECTED",
  );
  if (reused) return "This reference is used by another payment";
  for (const orderId of payment.orderIds) {
    const order = s.orders.find((o) => o.id === orderId);
    if (!order || ["CANCELLED", "REFUNDED", "FAILED", "COMPLETED"].includes(order.status))
      return "An order in this payment is closed";
    const health = giftOrderHealth(s, order, now).state;
    if (health === "ITEM_LEFT" || health === "TOO_LATE")
      return "An Item Shop item left the shop; a person must decide";
  }
  return null;
}
