import { createHmac, timingSafeEqual } from "node:crypto";
import { mutateState } from "@/server/repository";
import { processVerification } from "@/server/payment-provider";

export async function POST(request: Request) {
  const secret = process.env.VERIFY_ET_WEBHOOK_SECRET;
  if (!secret) return new Response(null, { status: 503 });
  const timestamp = request.headers.get("x-webhook-timestamp") || "";
  const signature = request.headers.get("x-webhook-signature") || "";
  const sent = Date.parse(timestamp);
  if (!Number.isFinite(sent) || Math.abs(Date.now() - sent) > 5 * 60000)
    return new Response(null, { status: 401 });
  const body = await request.text();
  if (body.length > 20000) return new Response(null, { status: 413 });
  const expected = `sha256=${createHmac("sha256", secret).update(`${timestamp}.${body}`).digest("hex")}`;
  const given = Buffer.from(signature);
  const correct = Buffer.from(expected);
  if (given.length !== correct.length || !timingSafeEqual(given, correct))
    return new Response(null, { status: 401 });
  let event: { event?: string; requestId?: string };
  try { event = JSON.parse(body); } catch { return new Response(null, { status: 400 }); }
  if (event.event !== "verification.completed" || !event.requestId || event.requestId.length > 150)
    return new Response(null, { status: 400 });
  const verificationId = await mutateState((s) => {
    const payment = s.paymentVerifications.find((item) => item.adapter === "VERIFY_ET" && item.providerRequestId === event.requestId);
    if (!payment || !["VERIFYING", "SUBMITTED"].includes(payment.status)) return null;
    const job = s.paymentJobs.find((item) => item.verificationId === payment.id && item.status !== "DONE");
    if (!job) return null;
    job.nextAttemptAt = new Date().toISOString();
    job.leaseUntil = null;
    job.leaseToken = null;
    job.status = "QUEUED";
    return payment.id;
  });
  if (verificationId) await processVerification(verificationId);
  return new Response(null, { status: 204 });
}
