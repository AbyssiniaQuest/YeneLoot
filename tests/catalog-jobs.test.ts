import { afterEach, describe, expect, it, vi } from "vitest";
import { createSeed } from "../src/lib/seed";
import type { State } from "../src/lib/types";
const holder = vi.hoisted(() => ({
  state: null as State | null,
  batch: vi.fn(),
}));
vi.mock("../src/server/repository", () => ({
  mutateState: async (action: (s: State) => unknown) => action(holder.state!),
  readState: async () => holder.state,
  supabaseConfigured: () => false,
}));
vi.mock("../src/server/providers", async (importOriginal) => {
  const original =
    await importOriginal<typeof import("../src/server/providers")>();
  return { ...original, catalogProvider: () => ({ getBatch: holder.batch }) };
});
import {
  processCatalogBatch,
  queueCatalogSync,
} from "../src/server/catalog-jobs";
afterEach(() => {
  vi.restoreAllMocks();
  holder.batch.mockReset();
});
function setup() {
  const s = createSeed();
  s.syncJobs = [];
  holder.state = s;
  return s;
}
describe("durable catalog batches", () => {
  it("cancels disabled provider jobs without fetching or deleting inventory", async () => {
    const s = setup(),
      count = s.games.length;
    await queueCatalogSync("dev-admin");
    s.platforms[0].isEnabled = false;
    expect(await processCatalogBatch()).toBe(false);
    expect(holder.batch).not.toHaveBeenCalled();
    expect(s.syncJobs[0].status).toBe("CANCELLED");
    expect(s.games).toHaveLength(count);
    expect(await queueCatalogSync("system-worker", true)).toBeNull();
  });
  it("deduplicates concurrent requests and commits pages without erasing overrides", async () => {
    const s = setup(),
      game = s.games[0];
    game.manualEtbPrice = 900;
    const first = await queueCatalogSync("dev-admin");
    expect(await queueCatalogSync("another-admin")).toBe(first);
    holder.batch
      .mockResolvedValueOnce({
        games: [{ ...game, originalUsdPrice: 70 }],
        nextCursor: "2",
        receivedCount: 100,
        filteredProducts: 99,
        sourceTotal: 8851,
      })
      .mockResolvedValueOnce({ games: [{ ...s.games[1] }], nextCursor: null });
    await processCatalogBatch();
    expect(s.syncJobs[0].cursor).toBe("2");
    expect(game.manualEtbPrice).toBe(900);
    expect(s.priceChanges.at(-1)?.reviewStatus).toBe("UNREVIEWED");
    await processCatalogBatch();
    expect(holder.batch.mock.calls[1][0]).toBe("2");
    expect(s.syncJobs[0].status).toMatch(/COMPLETED/);
    expect(s.syncJobs[0].itemsProcessed).toBe(2);
    expect(s.syncJobs[0].pagesFetched).toBe(2);
    expect(s.syncJobs[0].offersReceived).toBe(101);
    expect(s.syncJobs[0].filteredProducts).toBe(99);
    expect(s.syncJobs[0].sourceTotal).toBe(8851);
    expect(await processCatalogBatch()).toBe(false);
  });
  it("retains inventory, retries the same cursor and stops after repeated outages", async () => {
    const s = setup(),
      before = structuredClone(s.games);
    await queueCatalogSync("dev-admin");
    holder.batch.mockRejectedValue(
      new Error("upstream contains confidential error"),
    );
    for (let i = 0; i < 6; i++) {
      s.syncJobs[0].nextAttemptAt = new Date(0).toISOString();
      await processCatalogBatch();
    }
    expect(s.syncJobs[0].status).toBe("FAILED");
    expect(s.syncJobs[0].error).not.toContain("confidential");
    expect(s.games).toEqual(before);
    const failedId = s.syncJobs[0].id;
    s.syncJobs[0].cursor = "32";
    expect(await queueCatalogSync("dev-admin")).toBe(failedId);
    expect(s.syncJobs[0].status).toBe("QUEUED");
    expect(s.syncJobs[0].cursor).toBe("32");
  });
  it("leases each batch once and recovers abandoned leases", async () => {
    const s = setup();
    await queueCatalogSync("dev-admin");
    let finish!: (result: { games: typeof s.games; nextCursor: null }) => void;
    holder.batch.mockImplementationOnce(
      () =>
        new Promise((resolve) => {
          finish = resolve;
        }),
    );
    const active = processCatalogBatch();
    await vi.waitFor(() => expect(holder.batch).toHaveBeenCalledTimes(1));
    expect(await processCatalogBatch()).toBe(false);
    finish({ games: [s.games[0]], nextCursor: null });
    await active;
    expect(holder.batch).toHaveBeenCalledTimes(1);
    await queueCatalogSync("dev-admin");
    const job = s.syncJobs.at(-1)!;
    job.status = "RUNNING";
    job.leaseUntil = new Date(0).toISOString();
    holder.batch.mockResolvedValue({ games: [s.games[0]], nextCursor: null });
    expect(await processCatalogBatch()).toBe(true);
    expect(job.status).toMatch(/COMPLETED/);
  });
  it("schedules at most one catalog scan per day", async () => {
    const s = setup();
    await queueCatalogSync("system-worker", true);
    holder.batch.mockResolvedValue({ games: [s.games[0]], nextCursor: null, oldestModifiedAt: new Date().toISOString() });
    await processCatalogBatch();
    expect(await queueCatalogSync("system-worker", true)).toBeNull();
    expect(s.syncJobs).toHaveLength(1);
  });
  it("stops an incremental sync at its timestamp checkpoint without scanning the catalog", async () => {
    const s = setup();
    await queueCatalogSync("system-worker", true);
    holder.batch.mockResolvedValue({
      games: [{ ...s.games[0], title: "Updated catalog title" }],
      nextCursor: "2",
      oldestModifiedAt: new Date(Date.now() - 3 * 86400000).toISOString(),
    });
    await processCatalogBatch();
    expect(s.syncJobs[0].status).toBe("COMPLETED");
    expect(s.syncJobs[0].cursor).toBeNull();
    expect(s.games[0].title).toBe("Updated catalog title");
    expect(await processCatalogBatch()).toBe(false);
    expect(holder.batch).toHaveBeenCalledTimes(1);
  });
});
