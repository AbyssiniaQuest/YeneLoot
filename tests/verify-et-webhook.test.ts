import { afterEach, expect, it, vi } from "vitest";
import { createHmac } from "node:crypto";

const { state, processJob } = vi.hoisted(() => ({
  state: {
    paymentVerifications: [{ id: "attempt-1", adapter: "VERIFY_ET", providerRequestId: "request-1", status: "VERIFYING" }],
    paymentJobs: [{ verificationId: "attempt-1", status: "QUEUED", nextAttemptAt: "", leaseUntil: null, leaseToken: null }],
  },
  processJob: vi.fn(async () => {
    state.paymentVerifications[0].status = "AUTO_VERIFIED_AWAITING_ADMIN";
    state.paymentJobs[0].status = "DONE";
  }),
}));
vi.mock("../src/server/repository", () => ({ mutateState: (action: (value: typeof state) => unknown) => Promise.resolve(action(state)) }));
vi.mock("../src/server/payment-provider", () => ({ processVerification: processJob }));
import { POST } from "../src/app/api/webhooks/verify-et/route";

afterEach(() => { delete process.env.VERIFY_ET_WEBHOOK_SECRET; processJob.mockClear(); state.paymentVerifications[0].status = "VERIFYING"; state.paymentJobs[0].status = "QUEUED"; });

it("rejects unsigned webhooks and handles duplicate signed delivery once", async () => {
  process.env.VERIFY_ET_WEBHOOK_SECRET = "test-only-webhook-secret";
  const timestamp = new Date().toISOString();
  const body = JSON.stringify({ event: "verification.completed", requestId: "request-1" });
  const request = (signature: string) => new Request("http://localhost/api/webhooks/verify-et", {
    method: "POST", body,
    headers: { "x-webhook-timestamp": timestamp, "x-webhook-signature": signature },
  });
  expect((await POST(request("invalid"))).status).toBe(401);
  expect(processJob).not.toHaveBeenCalled();
  const signature = `sha256=${createHmac("sha256", process.env.VERIFY_ET_WEBHOOK_SECRET).update(`${timestamp}.${body}`).digest("hex")}`;
  expect((await POST(request(signature))).status).toBe(204);
  expect((await POST(request(signature))).status).toBe(204);
  expect(processJob).toHaveBeenCalledTimes(1);
});
