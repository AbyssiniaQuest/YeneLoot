import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

const calls = vi.hoisted(() => ({
  compare: vi.fn((a: string, b: string) => a === b),
  backfill: vi.fn(async () => ({ scanned: 0, sealed: 0, failed: 0 })),
  work: vi.fn(),
}));
vi.mock("../src/server/auth", () => ({ sameSecret: calls.compare }));
vi.mock("../src/server/payment-provider", () => ({
  processVerification: async () => false,
}));
vi.mock("../src/server/catalog-jobs", () => ({
  queueCatalogSync: async () => undefined,
  processCatalogBatch: async () => false,
}));
vi.mock("../src/server/providers", () => ({
  ensureShopFresh: async () => calls.work("shop"),
}));
vi.mock("../src/server/catalog-details", () => ({
  enrichStoredCatalogBatch: async () => undefined,
}));
vi.mock("../src/server/worker-queue", () => ({
  hasDueWorkerJob: async () => false,
}));
vi.mock("../src/server/repository", () => ({
  mutateState: async () => undefined,
}));
vi.mock("../src/lib/portal-workflow", () => ({
  cleanAbandonedSessions: () => undefined,
}));
vi.mock("../src/server/notification-cleanup", () => ({
  pruneNotifications: async () => 0,
}));
vi.mock("../src/server/customer-auth", () => ({
  cleanupStaleUnverifiedAccounts: async () => 0,
}));
vi.mock("../src/server/epic/bot-sync", () => ({
  syncStaleBots: async () => ({ synced: [], failed: [] }),
}));
vi.mock("../src/server/epic/credential-vault", () => ({
  encryptStoredEpicCredentials: calls.backfill,
}));
import { POST } from "../src/app/api/internal/payment-worker/route";

const request = (headers: Record<string, string> = {}, query = "") =>
  new Request(`https://store.example/api/internal/payment-worker${query}`, {
    method: "POST",
    headers,
  });

beforeEach(() => {
  vi.stubEnv("PAYMENT_WORKER_SECRET", "w".repeat(48));
  calls.compare.mockClear();
  calls.backfill.mockClear();
});
afterEach(() => vi.unstubAllEnvs());

describe("payment worker endpoint authentication", () => {
  it("rejects a missing or empty Authorization header before any comparison", async () => {
    for (const headers of [{}, { authorization: "" }] as Record<string, string>[]) {
      const response = await POST(request(headers));
      expect(response.status).toBe(401);
    }
    expect(calls.compare).not.toHaveBeenCalled();
    // A bare scheme is still rejected (the comparison itself is cheap now).
    expect((await POST(request({ authorization: "Bearer " }))).status).toBe(401);
  });

  it("rejects a wrong secret and accepts the right one", async () => {
    expect((await POST(request({ authorization: "Bearer nope" }))).status).toBe(401);
    expect(calls.compare).toHaveBeenCalledTimes(1);
    const ok = await POST(request({ authorization: `Bearer ${"w".repeat(48)}` }));
    expect(ok.status).toBe(200);
  });

  it("is closed when the secret is not configured", async () => {
    vi.stubEnv("PAYMENT_WORKER_SECRET", "");
    expect((await POST(request({ authorization: "Bearer anything" }))).status).toBe(401);
  });

  it("runs the Epic credential backfill on scheduled runs only", async () => {
    const authorization = `Bearer ${"w".repeat(48)}`;
    await POST(request({ authorization }));
    expect(calls.backfill).not.toHaveBeenCalled();
    await POST(request({ authorization }, "?scheduled=1"));
    expect(calls.backfill).toHaveBeenCalledTimes(1);
  });
});
