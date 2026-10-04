import { createHmac, timingSafeEqual } from "node:crypto";
import { mutateState } from "@/server/repository";
import { processVerification } from "@/server/payment-provider";

const MAX_BODY_BYTES = 64 * 1024;

// The declared size is checked first, and the stream is read in pieces and
// abandoned the moment it passes the limit, so an oversized (or endless) body is
// never held in memory. Returns null when the body is too large.
async function readBoundedText(request: Request): Promise<string | null> {
  const declared = Number(request.headers.get("content-length"));
  if (Number.isFinite(declared) && declared > MAX_BODY_BYTES) return null;
  if (!request.body) return "";
  const reader = request.body.getReader(),
    chunks: Uint8Array[] = [];
  let total = 0;
  while (true) {
    const { value, done } = await reader.read();
    if (done) break;
    total += value.byteLength;
    if (total > MAX_BODY_BYTES) {
      await reader.cancel();
      return null;
    }
    chunks.push(value);
  }
  const bytes = new Uint8Array(total);
  let offset = 0;
  for (const chunk of chunks) {
    bytes.set(chunk, offset);
    offset += chunk.byteLength;
  }
  return new TextDecoder().decode(bytes);
}

export async function POST(request: Request) {
  const secret = process.env.VERIFY_ET_WEBHOOK_SECRET;
  if (!secret) return new Response(null, { status: 503 });
  const timestamp = request.headers.get("x-webhook-timestamp") || "";
  const signature = request.headers.get("x-webhook-signature") || "";
  const sent = Date.parse(timestamp);
  if (!Number.isFinite(sent) || Math.abs(Date.now() - sent) > 5 * 60000)
    return new Response(null, { status: 401 });
  const body = await readBoundedText(request);
  if (body === null || body.length > 20000)
    return new Response(null, { status: 413 });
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
    // Only payments and their jobs change: no games catalog needed.
  }, { gameIds: [] });
  if (verificationId) await processVerification(verificationId);
  return new Response(null, { status: 204 });
}
