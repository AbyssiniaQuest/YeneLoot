import { sameSecret } from "@/server/auth";
import { processVerification } from "@/server/payment-provider";
import { queueCatalogSync, processCatalogBatch } from "@/server/catalog-jobs";
import { ensureShopFresh } from "@/server/providers";
import { enrichStoredCatalogBatch } from "@/server/catalog-details";
import { hasDueWorkerJob } from "@/server/worker-queue";
import { mutateState } from "@/server/repository";
import { cleanAbandonedSessions } from "@/lib/portal-workflow";
import { syncStaleBots } from "@/server/epic/bot-sync";
export async function POST(request: Request) {
  const secret = process.env.PAYMENT_WORKER_SECRET,
    supplied =
      request.headers.get("authorization")?.replace(/^Bearer /, "") || "";
  if (!secret || !sameSecret(secret, supplied))
    return Response.json({ error: "Unauthorized" }, { status: 401 });
  if (new URL(request.url).searchParams.get("scheduled") === "1") {
    if (process.env.CATALOG_AUTO_SYNC === "true")
      await queueCatalogSync("system-worker", true);
    await Promise.all([
      ensureShopFresh(),
      enrichStoredCatalogBatch(),
      mutateState((s) => cleanAbandonedSessions(s, 2)),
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
