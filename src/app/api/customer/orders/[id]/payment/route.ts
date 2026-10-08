import { z } from "zod";
import { createHash } from "node:crypto";
import { assertOrigin } from "@/server/auth";
import { requireCustomer } from "@/server/customer-auth";
import { consumeRateLimit, mutateState, readOperationalState } from "@/server/repository";
import { ownOrder, submitPayment, beginPaymentSession, cancelPaymentSession, normalizeReference } from "@/lib/portal-workflow";
import { paymentView } from "@/server/portal-view";
import { processVerification } from "@/server/payment-provider";
import { apiError, readJson } from "@/server/http";
import { liveGiftFacts } from "@/server/gift-facts";
import { clientIp } from "@/server/client-ip";
import { paymentAlertPayload, queueTelegramPaymentAlert } from "@/server/telegram-notifications";
// One wording for every rejected reference, so the answer never tells a
// customer whether some other order already holds it.
const REFERENCE_REJECTED =
  "This transaction reference could not be accepted. Check it carefully, or contact support if you believe it is correct.";
export async function GET(
  _request: Request,
  { params }: { params: Promise<{ id: string }> },
) {
  try {
    const p = await requireCustomer(),
      { id } = await params,
      s = await readOperationalState();
    return Response.json(paymentView(s, ownOrder(s, id, p.id)), {
      headers: { "Cache-Control": "private, no-store" },
    });
  } catch (error) {
    return apiError(error);
  }
}
export async function POST(
  request: Request,
  { params }: { params: Promise<{ id: string }> },
) {
  try {
    assertOrigin(request);
    const p = await requireCustomer(),
      { id } = await params;
    const input = z.union([
      z.object({ action: z.literal("start"), paymentMethodId: z.string().max(100) }).strict(),
      z.object({ action: z.literal("cancel"), reason: z.string().max(500).optional() }).strict(),
      z.object({
        paymentMethodId: z.string().max(100),
        reference: z.string().min(3).max(100),
      }).strict(),
    ]).parse(await readJson(request));
    // Item Shop gifts are re-checked against Epic right before a payment session
    // opens, so a customer is never asked to pay for something we can't deliver.
    const liveFacts = async (methodId: string) => {
      const current = await readOperationalState(),
        ord = ownOrder(current, id, p.id);
      const opening =
        !ord.paymentSession ||
        ord.paymentSession.methodId !== methodId ||
        Date.parse(ord.paymentSession.expiresAt) <= Date.now();
      return ord.orderType === "FORTNITE_GIFT" && opening
        ? {
            facts: await liveGiftFacts(ord.epicUsername, {
              includeBotId: ord.sellerAccountId,
            }),
          }
        : undefined;
    };
    if ("action" in input) {
      const gift = input.action === "start" ? await liveFacts(input.paymentMethodId) : undefined;
      const view = await mutateState((s) => {
        if (input.action === "start") {
          beginPaymentSession(s, id, p.id, input.paymentMethodId, gift);
        } else if (input.action === "cancel") {
          cancelPaymentSession(s, id, p.id, input.reason);
        }
        return paymentView(s, ownOrder(s, id, p.id));
      });
      return Response.json(view, {
        headers: { "Cache-Control": "private, no-store" },
      });
    }
    const state = await readOperationalState();
    const order = ownOrder(state, id, p.id);
    const limit = state.settings.paymentSubmissionLimit || 5;

    if (order.paymentSession?.verificationProvider === "VERIFY_ET") {
      const ip = clientIp(request);
      // "local" means no proxy headers at all (local demo): nothing to count.
      if (ip !== "local") await consumeRateLimit(`verify-ip:${createHash("sha256").update(ip).digest("hex")}`, 30, 900000);
    }
    await consumeRateLimit(`verify:${p.id}:${id}`, limit, 900000);
    // Across all of this customer's orders, so probing is not multiplied by
    // opening more orders.
    await consumeRateLimit(`verify-customer:${p.id}`, Math.max(limit * 4, 20), 900000);

    // Immediate duplicate reference rejection before calling Verify.ET. This
    // runs only AFTER the rate limits above are spent, and says nothing about
    // whether another order owns the reference.
    const normalized = normalizeReference(input.reference);
    const existing = state.paymentVerifications.find(
      (v) => v.transactionReference === normalized,
    );
    if (existing && (!existing.orderIds.includes(id) || existing.customerId !== p.id)) {
      return Response.json(
        { error: REFERENCE_REJECTED },
        { status: 400 },
      );
    }
    const { v, alert } = await mutateState((s) => {
      const ord = ownOrder(s, id, p.id);
      if (!ord.paymentSession || ord.paymentSession.methodId !== input.paymentMethodId) {
        // The customer says they have already paid: record the reference even
        // if the delivery window has since closed, so it can be refunded.
        beginPaymentSession(s, id, p.id, input.paymentMethodId, { facts: null, enforce: false });
      }
      const known = s.paymentVerifications.length;
      const verification = submitPayment(s, id, p.id, input.paymentMethodId, input.reference);
      // Only a reference that was newly recorded alerts the admin; sending the
      // same reference again returns the existing record and stays quiet.
      return {
        v: verification,
        alert:
          s.paymentVerifications.length > known
            ? paymentAlertPayload(s, verification, p)
            : undefined,
      };
    });
    // After the reference is saved, outside the state update, and never awaited:
    // a Telegram problem cannot undo or delay the customer's submission.
    if (alert) queueTelegramPaymentAlert(alert);
    await processVerification(v.id);
    const s = await readOperationalState();
    return Response.json(paymentView(s, ownOrder(s, id, p.id)), {
      headers: { "Cache-Control": "private, no-store" },
    });
  } catch (error) {
    if (error instanceof Error && error.message.includes("DUPLICATE_REFERENCE")) {
      return Response.json(
        { error: REFERENCE_REJECTED },
        { status: 400 },
      );
    }
    return apiError(error);
  }
}
