import "server-only";
import { randomUUID } from "node:crypto";
import { mutateState } from "./repository";
import { readStorefrontState } from "./catalog";
import { providerAdapter } from "@/lib/catalog-providers";
import { applyCatalogSync, catalogProvider } from "./providers";

// Cursor and lease fields persist in the existing catalog_sync_jobs JSONB records.
// Each page commits independently; a crash resumes at the last committed cursor.
export async function queueCatalogSync(
  adminId: string,
  scheduled = false,
  providerId?: string,
) {
  return mutateState((s) => {
    const provider = s.platforms.find((p) =>
      providerId
        ? p.id === providerId
        : p.isEnabled && providerAdapter(p) !== "manual",
    );
    if (!provider?.isEnabled) {
      if (scheduled) return null;
      throw new Error("No enabled catalog provider");
    }
    catalogProvider(provider);
    const active = s.syncJobs.find(
      (j) =>
        j.providerId === provider.id &&
        j.requestedBy &&
        ["QUEUED", "RUNNING"].includes(j.status),
    );
    if (active) {
      if (!scheduled && active.mode !== "FULL")
        throw new Error("An incremental sync is active. Start the full sync after it finishes.");
      return scheduled ? null : active.id;
    }
    if (!scheduled) {
      const resumable = s.syncJobs
        .filter((job) =>
          job.providerId === provider.id &&
          job.mode === "FULL" &&
          job.status === "FAILED" &&
          job.cursor &&
          Date.parse(job.startedAt) > Date.now() - 2 * 3600000,
        )
        .sort((a, b) => b.startedAt.localeCompare(a.startedAt))[0];
      if (resumable) {
        resumable.status = "QUEUED";
        resumable.error = "";
        resumable.batchAttempts = 0;
        resumable.nextAttemptAt = new Date().toISOString();
        resumable.completedAt = null;
        return resumable.id;
      }
    }
    if (
      scheduled &&
      s.syncJobs.some(
        (j) =>
          j.providerId === provider.id &&
          Date.parse(j.startedAt) > Date.now() - 86400000,
      )
    )
      return null;
    const now = new Date().toISOString(),
      id = randomUUID();
    const lastCompleted = s.syncJobs
      .filter((j) => j.providerId === provider.id && j.status === "COMPLETED" && j.completedAt)
      .map((j) => j.completedAt!)
      .sort()
      .at(-1);
    s.syncJobs.push({
      id,
      providerId: provider.id,
      mode: scheduled ? "INCREMENTAL" : "FULL",
      modifiedSince: scheduled
        ? new Date((lastCompleted ? Date.parse(lastCompleted) : Date.now() - 86400000) - 3600000).toISOString()
        : null,
      startedAt: now,
      completedAt: null,
      status: "QUEUED",
      itemsProcessed: 0,
      pagesFetched: 0,
      offersReceived: 0,
      duplicatesSkipped: 0,
      failedProducts: 0,
      filteredProducts: 0,
      itemsCreated: 0,
      itemsUpdated: 0,
      priceChangesFound: 0,
      errorCount: 0,
      error: "",
      cursor: null,
      requestedBy: adminId,
      batchAttempts: 0,
      nextAttemptAt: now,
      leaseToken: null,
      leaseUntil: null,
    });
    return id;
  }, { gameIds: [] });
}
export async function processCatalogBatch() {
  const claim = await mutateState((s) => {
    const enabled = (id?: string) =>
      s.platforms.some(
        (p) =>
          p.isEnabled && (id ? p.id === id : providerAdapter(p) === "epic"),
      );
    for (const job of s.syncJobs)
      if (
        ["QUEUED", "RUNNING"].includes(job.status) &&
        !enabled(job.providerId)
      ) {
        job.status = "CANCELLED";
        job.error = "Provider disabled; inventory retained";
        job.completedAt = new Date().toISOString();
        job.leaseToken = null;
        job.leaseUntil = null;
      }
    const job = s.syncJobs.find(
      (j) =>
        j.requestedBy &&
        ["QUEUED", "RUNNING"].includes(j.status) &&
        (!j.nextAttemptAt || Date.parse(j.nextAttemptAt) <= Date.now()) &&
        (!j.leaseUntil || Date.parse(j.leaseUntil) <= Date.now()),
    );
    if (!job) return null;
    job.status = "RUNNING";
    job.leaseToken = randomUUID();
    job.leaseUntil = new Date(Date.now() + 120000).toISOString();
    job.batchAttempts = (job.batchAttempts || 0) + 1;
    return structuredClone(job);
  }, { gameIds: [] });
  if (!claim) return false;
  try {
    const state = await readStorefrontState();
    const provider = state.platforms.find((p) =>
      claim.providerId
        ? p.id === claim.providerId
        : providerAdapter(p) === "epic",
    );
    if (!provider) throw new Error("Provider unavailable");
    const page = await catalogProvider(provider).getBatch(claim.cursor);
    if (page.nextCursor && page.nextCursor === claim.cursor)
      throw new Error("Provider repeated its cursor");
    if (!page.games.length && !page.nextCursor && !claim.itemsProcessed)
      throw new Error("Empty catalog; previous inventory retained");
    if (claim.mode === "INCREMENTAL" && !page.oldestModifiedAt)
      throw new Error("Provider omitted modification timestamps; incremental sync stopped safely");
    const nextCursor = claim.mode === "INCREMENTAL" && claim.modifiedSince &&
      Date.parse(page.oldestModifiedAt!) <= Date.parse(claim.modifiedSince)
      ? null : page.nextCursor;
    await mutateState((s) => {
      const job = s.syncJobs.find((j) => j.id === claim.id)!;
      if (job.leaseToken !== claim.leaseToken) return;
      if (!s.platforms.some((p) => p.id === provider.id && p.isEnabled)) {
        job.status = "CANCELLED";
        job.completedAt = new Date().toISOString();
        job.leaseToken = null;
        job.leaseUntil = null;
        return;
      }
      const result = applyCatalogSync(
        s,
        page.games.map((g) => ({ ...g, platformId: provider.id })),
        claim.requestedBy!,
      );
      job.itemsProcessed += page.games.length;
      job.pagesFetched = (job.pagesFetched || 0) + 1;
      job.offersReceived = (job.offersReceived || 0) + (page.receivedCount ?? page.games.length);
      job.failedProducts = (job.failedProducts || 0) + (page.failedProducts || 0);
      job.filteredProducts = (job.filteredProducts || 0) + (page.filteredProducts || 0);
      job.duplicatesSkipped = (job.duplicatesSkipped || 0) + result.duplicatesSkipped;
      job.sourceTotal = page.sourceTotal ?? job.sourceTotal;
      job.itemsCreated += result.created;
      job.itemsUpdated += result.updated;
      job.priceChangesFound += result.changes;
      job.cursor = nextCursor;
      job.status = nextCursor
        ? "QUEUED"
        : process.env.EPIC_PROVIDER === "mock"
          ? "MOCK_COMPLETED"
          : "COMPLETED";
      job.completedAt = nextCursor ? null : new Date().toISOString();
      job.batchAttempts = 0;
      job.error = "";
      job.leaseToken = null;
      job.leaseUntil = null;
    }, { catalogLookup: {
      providerId: provider.id,
      externalIds: page.games.map((g) => g.externalId),
      slugs: page.games.map((g) => g.slug),
    } });
  } catch (error) {
    console.error("Catalog batch failed", error);
    await mutateState((s) => {
      const job = s.syncJobs.find((j) => j.id === claim.id)!;
      if (job.leaseToken !== claim.leaseToken) return;
      job.errorCount++;
      const safeReason = error instanceof Error &&
        /^(EGData catalog provider returned \d{3}|EGData catalog provider timed out|EGData returned an empty page|Provider repeated its cursor)$/.test(error.message)
        ? error.message
        : "Provider or database batch error; see Railway logs";
      job.error = `Page ${claim.cursor ?? "1"}: ${safeReason}. Existing inventory retained.`;
      job.status = (job.batchAttempts || 0) >= 6 ? "FAILED" : "QUEUED";
      job.nextAttemptAt = new Date(Date.now() + Math.min(300000, 5000 * 2 ** ((job.batchAttempts || 1) - 1))).toISOString();
      job.completedAt =
        job.status === "FAILED" ? new Date().toISOString() : null;
      job.leaseToken = null;
      job.leaseUntil = null;
    }, { gameIds: [] });
  }
  return true;
}
