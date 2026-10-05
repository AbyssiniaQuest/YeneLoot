import type { Order } from "./types";
import type { OrderStage } from "./order-stage";

export type Tone = "gray" | "blue" | "yellow" | "green" | "red";

/**
 * Colour of the Payment badge. It follows the payment alone, so a delivered or
 * finished order can never make an unverified payment look verified.
 */
export function paymentTone(status: string): Tone {
  switch (status) {
    case "VERIFIED":
      return "green";
    case "AUTO_VERIFIED_AWAITING_ADMIN":
    case "MANUAL_REVIEW":
      return "yellow";
    case "PENDING":
      return "blue";
    case "REJECTED":
      return "red";
    default:
      return "gray";
  }
}

/** Colour of the Stage badge: what has to happen next. */
export function stageTone(stage: OrderStage, o: Pick<Order, "status">): Tone {
  switch (stage) {
    case "payment":
    case "review":
      return "yellow";
    case "ready":
      return "green";
    case "waiting":
      return "blue";
    case "problem":
      return "red";
    default:
      return o.status === "COMPLETED" ? "green" : "gray";
  }
}

/** "Done" says little: name how the order ended. */
export function doneLabel(o: Pick<Order, "status">) {
  return o.status === "COMPLETED"
    ? "Delivered"
    : o.status === "REFUNDED"
      ? "Refunded"
      : o.status === "CANCELLED"
        ? "Cancelled"
        : "Done";
}

/** An order that was handed over although its payment never reached "verified". */
export function deliveredWithoutVerifiedPayment(
  o: Pick<Order, "status" | "fulfillmentStatus" | "paymentStatus">,
) {
  return (
    (o.status === "COMPLETED" || o.fulfillmentStatus === "DELIVERED") &&
    o.paymentStatus !== "VERIFIED"
  );
}
