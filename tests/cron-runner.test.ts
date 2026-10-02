import { describe, expect, it, vi } from "vitest";
import { runWorker } from "../scripts/payment-worker.mjs";

const options = { url: "https://store.example", secret: "test-secret", sleep: async () => {} };
describe("bounded Railway cron recovery", () => {
  it("recovers from the observed HTTP 500 without an unhandled crash", async () => {
    const fetcher = vi.fn().mockResolvedValueOnce(new Response(null, { status: 500 }))
      .mockResolvedValueOnce(Response.json({ ok: true, more: false }));
    expect(await runWorker({ ...options, fetcher })).toBe(1);
    expect(fetcher).toHaveBeenCalledTimes(2);
  });
  it("keeps permanent authorization errors visible and does not retry them", async () => {
    const fetcher = vi.fn().mockResolvedValue(new Response(null, { status: 401 }));
    await expect(runWorker({ ...options, fetcher })).rejects.toThrow("HTTP 401");
    expect(fetcher).toHaveBeenCalledTimes(1);
  });
  it("bounds an outage to three attempts and still reports failure", async () => {
    const fetcher = vi.fn().mockRejectedValue(new Error("network unavailable"));
    await expect(runWorker({ ...options, fetcher })).rejects.toThrow("bounded retries");
    expect(fetcher).toHaveBeenCalledTimes(3);
  });
  it("caps a busy queue at ten batches", async () => {
    const fetcher = vi.fn().mockImplementation(async () => Response.json({ ok: true, more: true }));
    expect(await runWorker({ ...options, fetcher })).toBe(10);
    expect(fetcher).toHaveBeenCalledTimes(10);
  });
});
