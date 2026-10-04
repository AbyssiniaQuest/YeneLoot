import { afterEach, expect, it, vi } from "vitest";

const mutate = vi.hoisted(() => vi.fn());
vi.mock("../src/server/repository", () => ({ mutateState: mutate }));
vi.mock("../src/server/payment-provider", () => ({ processVerification: vi.fn() }));
import { POST } from "../src/app/api/webhooks/verify-et/route";

afterEach(() => {
  delete process.env.VERIFY_ET_WEBHOOK_SECRET;
  mutate.mockReset();
});

const headers = () => ({
  "x-webhook-timestamp": new Date().toISOString(),
  "x-webhook-signature": "sha256=00",
});

it("rejects a declared body over 64 KB with 413 before reading it", async () => {
  process.env.VERIFY_ET_WEBHOOK_SECRET = "test-only-webhook-secret";
  let read = false;
  const body = new ReadableStream(
    {
      pull(controller) {
        read = true;
        controller.close();
      },
    },
    { highWaterMark: 0 },
  );
  const response = await POST(
    new Request("http://localhost/api/webhooks/verify-et", {
      method: "POST",
      body,
      duplex: "half",
      headers: { ...headers(), "content-length": String(64 * 1024 + 1) },
    } as RequestInit),
  );
  expect(response.status).toBe(413);
  expect(read).toBe(false);
});

it("stops reading a stream that passes 64 KB even when no length is declared", async () => {
  process.env.VERIFY_ET_WEBHOOK_SECRET = "test-only-webhook-secret";
  let pulled = 0;
  const body = new ReadableStream({
    pull(controller) {
      pulled++;
      controller.enqueue(new Uint8Array(16 * 1024));
      if (pulled > 1000) controller.close();
    },
  });
  const response = await POST(
    new Request("http://localhost/api/webhooks/verify-et", {
      method: "POST",
      body,
      duplex: "half",
      headers: headers(),
    } as RequestInit),
  );
  expect(response.status).toBe(413);
  // 64 KB is 4 chunks of 16 KB: it gave up long before the 1000 it could send.
  expect(pulled).toBeLessThan(20);
});

it("still accepts a small body and checks its signature as before", async () => {
  process.env.VERIFY_ET_WEBHOOK_SECRET = "test-only-webhook-secret";
  const response = await POST(
    new Request("http://localhost/api/webhooks/verify-et", {
      method: "POST",
      body: JSON.stringify({ event: "verification.completed", requestId: "r" }),
      headers: headers(),
    }),
  );
  expect(response.status).toBe(401);
});

it("keeps the older 20,000-character limit for small declared bodies", async () => {
  process.env.VERIFY_ET_WEBHOOK_SECRET = "test-only-webhook-secret";
  const response = await POST(
    new Request("http://localhost/api/webhooks/verify-et", {
      method: "POST",
      body: "x".repeat(30000),
      headers: headers(),
    }),
  );
  expect(response.status).toBe(413);
});
