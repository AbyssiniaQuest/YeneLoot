import "server-only";
import type { PaymentVerification } from "@/lib/portal-types";
import type { VerifyEtReceipt } from "@/lib/verify-et";

const BASE = "https://verify.et";
export type VerifyEtResponse =
  | { kind: "completed"; requestId: string | null; receipt: VerifyEtReceipt | null }
  | { kind: "queued"; requestId: string; retryAfterMs: number }
  | { kind: "unavailable"; retryAfterMs: number; reason: string };

async function parseResponse(response: Response): Promise<Record<string, unknown> | null> {
  const body = await response.text();
  if (body.length > 50000) return null;
  try {
    const value = JSON.parse(body);
    return value && typeof value === "object" && !Array.isArray(value) ? value : null;
  } catch { return null; }
}
function complete(body: Record<string, unknown>, id: string | null): VerifyEtResponse {
  const data = Array.isArray(body.data) ? body.data[0] : body.data;
  const receipt = data && typeof data === "object" && !Array.isArray(data) ? data as VerifyEtReceipt : null;
  return { kind: "completed", requestId: id, receipt };
}
export class VerifyEtPaymentVerificationProvider {
  async verifyTransaction(payment: PaymentVerification): Promise<VerifyEtResponse> {
    const bank = payment.bank?.trim().toLowerCase();
    if (!bank || !["telebirr", "cbe"].includes(bank))
      return { kind: "unavailable", retryAfterMs: 0, reason: "Unsupported Verify.ET bank configuration" };
    const apiKey = process.env.VERIFY_ET_API_KEY;
    if (!apiKey) return { kind: "unavailable", retryAfterMs: 0, reason: "Verify.ET configuration needs Admin attention" };
    const poll = Boolean(payment.providerRequestId);
    const url = poll
      ? `${BASE}/api/verify/${encodeURIComponent(payment.providerRequestId!)}`
      : `${BASE}/api/verify?waitMs=5000`;
    let response: Response;
    try {
      response = await fetch(url, {
        method: poll ? "GET" : "POST",
        headers: {
          "x-api-key": apiKey,
          ...(!poll ? { "Content-Type": "application/json", "Idempotency-Key": payment.id } : {}),
        },
        ...(!poll ? { body: JSON.stringify({
          bank,
          transactionNumber: payment.transactionReference,
          settlementAccount: payment.expectedReceiver,
          ...(process.env.VERIFY_ET_WEBHOOK_SECRET && process.env.APP_URL?.startsWith("https://")
            ? { webhookUrl: new URL("/api/webhooks/verify-et", process.env.APP_URL).toString() }
            : {}),
        }) } : {}),
        signal: AbortSignal.timeout(12000),
        cache: "no-store",
        redirect: "error",
      });
    } catch {
      return { kind: "unavailable", retryAfterMs: 30000, reason: "Verify.ET connection unavailable" };
    }
    let body: Record<string, unknown> | null;
    try { body = await parseResponse(response); }
    catch { return { kind: "unavailable", retryAfterMs: 30000, reason: "Verify.ET response unavailable" }; }
    const requestId = typeof body?.requestId === "string" ? body.requestId : payment.providerRequestId || null;
    const statusSource = body?.verification && typeof body.verification === "object"
      ? body.verification as Record<string, unknown>
      : body?.data && typeof body.data === "object" && !Array.isArray(body.data)
        ? body.data as Record<string, unknown> : null;
    if (response.status === 202 || ["queued", "running"].includes(String(statusSource?.processingStatus)) || (response.status === 503 && requestId)) {
      if (!requestId) return { kind: "unavailable", retryAfterMs: 0, reason: "Verify.ET returned no request ID" };
      const links = body?.links && typeof body.links === "object" ? body.links as Record<string, unknown> : null;
      const retry = Number(response.headers.get("Retry-After")) * 1000 || Number(links?.pollAfterMs) || 15000;
      return { kind: "queued", requestId, retryAfterMs: Math.max(1500, Math.min(retry, 60000)) };
    }
    if (response.ok && body?.success === true) return complete(body, requestId);
    const retry = Number(response.headers.get("Retry-After")) * 1000;
    const reason = [401,403].includes(response.status) ? "Verify.ET credentials or permissions need Admin attention"
      : response.status === 402 ? "Verify.ET credits need Admin attention"
      : response.status === 429 ? "Verify.ET rate limit"
      : "Verify.ET unavailable or returned an invalid response";
    return { kind: "unavailable", retryAfterMs: [429,503].includes(response.status) ? Math.max(15000, Math.min(retry || 30000, 300000)) : 0, reason };
  }
}
