import "server-only";
import { serviceClient, supabaseConfigured } from "./repository";

// Avoid loading the catalog and customer records to discover an empty queue.
// The existing transactional claim still performs the final eligibility check.
export async function hasDueWorkerJob(kind: "payment" | "catalog") {
  if (!supabaseConfigured()) return true;
  const now = new Date().toISOString();
  let query = serviceClient()
    .from(kind === "payment" ? "payment_verification_jobs" : "catalog_sync_jobs")
    .select("id")
    .or(`data->>leaseUntil.is.null,data->>leaseUntil.lte.${now}`)
    .limit(1);
  query = kind === "payment"
    ? query.neq("data->>status", "DONE").lte("data->>nextAttemptAt", now)
    : query.in("data->>status", ["QUEUED", "RUNNING"])
      .not("data->>requestedBy", "is", null)
      .or(`data->>nextAttemptAt.is.null,data->>nextAttemptAt.lte.${now}`);
  const { data, error } = await query.abortSignal(AbortSignal.timeout(8000));
  if (error) throw new Error("Background queue unavailable");
  return !!data?.length;
}
