import { z } from "zod";
import { createHash } from "node:crypto";
import { assertOrigin } from "@/server/auth";
import { requireCustomer } from "@/server/customer-auth";
import { consumeRateLimit, mutateState, readOperationalState } from "@/server/repository";
import { ownOrder, submitPayment, beginPaymentSession, cancelPaymentSession, normalizeReference } from "@/lib/portal-workflow";
import { paymentView } from "@/server/portal-view";
import { processVerification } from "@/server/payment-provider";
import { apiError, readJson } from "@/server/http";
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
    if ("action" in input) {
      const view = await mutateState((s) => {
        if (input.action === "start") {
          beginPaymentSession(s, id, p.id, input.paymentMethodId);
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

    // Immediate duplicate reference rejection before calling Verify.ET
    const normalized = normalizeReference(input.reference);
    const existing = state.paymentVerifications.find(
      (v) => v.transactionReference === normalized,
    );
    if (existing && (!existing.orderIds.includes(id) || existing.customerId !== p.id)) {
      return Response.json(
        { error: "This transaction reference has already been used for another order." },
        { status: 400 },
      );
    }

    if (order.paymentSession?.verificationProvider === "VERIFY_ET") {
      const ip = request.headers.get("x-real-ip") || request.headers.get("x-forwarded-for")?.split(",")[0]?.trim();
      if (ip) await consumeRateLimit(`verify-ip:${createHash("sha256").update(ip).digest("hex")}`, 30, 900000);
    }
    await consumeRateLimit(`verify:${p.id}:${id}`, limit, 900000);
    const v = await mutateState((s) => {
      const ord = ownOrder(s, id, p.id);
      if (!ord.paymentSession || ord.paymentSession.methodId !== input.paymentMethodId) {
        beginPaymentSession(s, id, p.id, input.paymentMethodId);
      }
      return submitPayment(s, id, p.id, input.paymentMethodId, input.reference);
    });
    await processVerification(v.id);
    const s = await readOperationalState();
    return Response.json(paymentView(s, ownOrder(s, id, p.id)), {
      headers: { "Cache-Control": "private, no-store" },
    });
  } catch (error) {
    if (error instanceof Error && error.message.includes("DUPLICATE_REFERENCE")) {
      return Response.json(
        { error: "This transaction reference has already been used for another order." },
        { status: 400 },
      );
    }
    return apiError(error);
  }
}
