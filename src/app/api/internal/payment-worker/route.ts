import { sameSecret } from "@/server/auth";
import { processVerification } from "@/server/payment-provider";
import { queueCatalogSync, processCatalogBatch } from "@/server/catalog-jobs";
import { ensureShopFresh } from "@/server/providers";
import { enrichStoredCatalogBatch } from "@/server/catalog-details";
import { hasDueWorkerJob } from "@/server/worker-queue";
import { mutateState } from "@/server/repository";
import { cleanAbandonedSessions } from "@/lib/portal-workflow";
import { sendDailySummary } from "@/lib/daily-summary";
import { autoAssignWaitingSellers } from "@/lib/manual-workflow";
import { pruneNotifications } from "@/server/notification-cleanup";
import { syncStaleBots } from "@/server/epic/bot-sync";
import { cleanupStaleUnverifiedAccounts } from "@/server/customer-auth";
import { encryptStoredEpicCredentials } from "@/server/epic/credential-vault";
export async function POST(request: Request) {
  const secret = process.env.PAYMENT_WORKER_SECRET,
    supplied =
      request.headers.get("authorization")?.replace(/^Bearer /, "") || "";
  // A missing/empty header is rejected before any comparison work.
  if (!secret || !supplied || !sameSecret(secret, supplied))
    return Response.json({ error: "Unauthorized" }, { status: 401 });
  if (new URL(request.url).searchParams.get("scheduled") === "1") {
    if (process.env.CATALOG_AUTO_SYNC === "true")
      await queueCatalogSync("system-worker", true);
    // Idempotent; encrypts any Epic bot credentials still stored as plaintext
    // before the bot sync below touches them. Never throws.
    await encryptStoredEpicCredentials();
    await Promise.all([
      ensureShopFresh(),
      enrichStoredCatalogBatch(),
      mutateState((s) => cleanAbandonedSessions(s, 2), { gameIds: [] }),
      // Once a day from 08:00 store time: a short "what is waiting" note for staff;
      // and, in AUTO_ASSIGN mode, an Epic account for paid orders still waiting for one.
      mutateState((s) => { sendDailySummary(s); autoAssignWaitingSellers(s); }, { gameIds: [] }).catch((e) => console.error("[worker] daily summary failed", e instanceof Error ? e.message : "unknown")),
      pruneNotifications(),
      cleanupStaleUnverifiedAccounts().catch((e) => console.error("[worker] stale account cleanup failed", e instanceof Error ? e.message : "unknown")),
      // Never let a slow Epic hold up payment verification below.
      Promise.race([
        syncStaleBots(),
        new Promise((resolve) => setTimeout(resolve, 15_000)),
      ]),
    ]);
  }
  const payment = await hasDueWorkerJob("payment") && await processVerification();
  const catalog = await hasDueWorkerJob("catalog") && await processCatalogBatch();
  return Response.json(
    { ok: true, more: payment || catalog },
    { headers: { "Cache-Control": "no-store" } },
  );
}
