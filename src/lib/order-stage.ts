import type { Order, State } from "./types";
import { orderQueue, type QueueCategory } from "./manual-workflow";
import { giftOrderHealth } from "./gift-schedule";

/**
 * One answer to "where is this order?" for every admin screen. It is built on
 * the same rule as the Overview queue (`orderQueue`), so a count shown on the
 * Orders page can never disagree with the Overview.
 */
export const ORDER_STAGES = [
  { id: "payment", title: "Check payment", hint: "A payment needs a person" },
  { id: "ready", title: "Ready to deliver", hint: "Send it and mark delivered" },
  { id: "review", title: "Needs review", hint: "Approve or assign a seller" },
  { id: "waiting", title: "Waiting", hint: "On the customer or the 48-hour wait" },
  { id: "problem", title: "Problems", hint: "Failed, refund or item left the shop" },
  { id: "done", title: "Done", hint: "Delivered, cancelled or refunded" },
] as const;
export type OrderStage = (typeof ORDER_STAGES)[number]["id"];

const STAGE_OF: Record<QueueCategory, OrderStage> = {
  payment: "payment",
  ready: "ready",
  reply: "review",
  assignment: "review",
  customer: "waiting",
  friendship: "waiting",
  problem: "problem",
};

export function orderStage(s: State, o: Order, now = new Date()): OrderStage {
  const queue = orderQueue(s, o, now);
  return queue ? STAGE_OF[queue] : "done";
}

/** Older bookmarked filters keep working: they map onto the new stages. */
export const LEGACY_STAGE_FILTERS: Record<string, OrderStage> = {
  needs_payment_review: "payment",
  AUTO_VERIFIED_AWAITING_ADMIN: "payment",
  MANUAL_REVIEW: "payment",
  ready_to_deliver: "ready",
  friendship: "waiting",
  completed: "done",
  COMPLETED: "done",
};

/** The single sentence that says what to do next with an order. */
export function orderNextStep(s: State, o: Order, now = new Date()): string {
  const queue = orderQueue(s, o, now);
  if (!queue) return "This order is closed. Review its history below.";
  switch (queue) {
    case "problem": {
      const health = giftOrderHealth(s, o, now).state;
      return health === "ITEM_LEFT" || health === "TOO_LATE"
        ? "Decide: deliver this order anyway or refund it (see the delivery warning below)."
        : "Something went wrong with this order. Resolve it or start a refund below.";
    }
    case "payment":
      return o.paymentStatus === "AUTO_VERIFIED_AWAITING_ADMIN"
        ? "Payment auto-verified by Verify.ET. Review and approve below to unlock delivery."
        : o.paymentStatus === "MANUAL_REVIEW"
          ? `Payment flagged for manual review: ${o.failureReason || "check the reference and receipt below"}.`
          : "Review the submitted payment below.";
    case "reply":
      return "Confirm availability below.";
    case "assignment":
      return "Assign one of our Epic accounts below.";
    case "customer":
      return o.paymentStatus === "VERIFIED"
        ? "Waiting for the customer to send the friend request."
        : "Waiting for the customer's payment. You can answer questions in the conversation.";
    case "friendship":
      return "Waiting for the 48-hour friendship. It unlocks by itself once Epic shows it, or verify it below.";
    case "ready":
      return "Send the item in the customer conversation, then mark it delivered.";
  }
}
