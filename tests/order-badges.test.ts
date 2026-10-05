import { describe, expect, it } from "vitest";
import {
  paymentTone,
  stageTone,
  doneLabel,
  deliveredWithoutVerifiedPayment,
} from "../src/lib/order-badges";

describe("order table badges", () => {
  it("colours the payment by the payment alone", () => {
    expect(paymentTone("VERIFIED")).toBe("green");
    expect(paymentTone("AUTO_VERIFIED_AWAITING_ADMIN")).toBe("yellow");
    expect(paymentTone("MANUAL_REVIEW")).toBe("yellow");
    expect(paymentTone("PENDING")).toBe("blue");
    expect(paymentTone("REJECTED")).toBe("red");
    // A payment that was never submitted is never green or red.
    expect(paymentTone("NOT_SUBMITTED")).toBe("gray");
  });

  it("names how a finished order ended", () => {
    expect(doneLabel({ status: "COMPLETED" })).toBe("Delivered");
    expect(doneLabel({ status: "CANCELLED" })).toBe("Cancelled");
    expect(doneLabel({ status: "REFUNDED" })).toBe("Refunded");
  });

  it("colours the stage by what happens next", () => {
    expect(stageTone("payment", { status: "PAYMENT_REVIEW" })).toBe("yellow");
    expect(stageTone("ready", { status: "PAID" })).toBe("green");
    expect(stageTone("waiting", { status: "PAID" })).toBe("blue");
    expect(stageTone("problem", { status: "FAILED" })).toBe("red");
    expect(stageTone("done", { status: "COMPLETED" })).toBe("green");
    expect(stageTone("done", { status: "CANCELLED" })).toBe("gray");
  });

  it("flags an order delivered without a verified payment", () => {
    expect(
      deliveredWithoutVerifiedPayment({
        status: "COMPLETED",
        fulfillmentStatus: "DELIVERED",
        paymentStatus: "NOT_SUBMITTED",
      }),
    ).toBe(true);
    expect(
      deliveredWithoutVerifiedPayment({
        status: "COMPLETED",
        fulfillmentStatus: "DELIVERED",
        paymentStatus: "VERIFIED",
      }),
    ).toBe(false);
    expect(
      deliveredWithoutVerifiedPayment({
        status: "NEW",
        fulfillmentStatus: "NOT_READY",
        paymentStatus: "NOT_SUBMITTED",
      }),
    ).toBe(false);
  });
});
