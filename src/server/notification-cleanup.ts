import "server-only";
import { serviceClient, supabaseConfigured } from "./repository";

// Notifications pile up: every customer message adds one per active staff
// member and nothing used to remove them. The database function
// `prune_user_notifications` (supabase/migrations/202610050003_notification_prune.sql)
// deletes READ notifications older than 30 days and READ notifications beyond
// the newest 500 per user. Unread ones are never deleted.
//
// The snapshot writer (commit_store_delta) only inserts and updates rows, so
// deleting inside a state mutation would not reach the database; the cleanup is
// therefore a direct database call.
const EVERY_MS = 3_600_000;
let lastRun = 0;

/**
 * Safe to call as often as the worker ticks: it runs at most once an hour per
 * server process, never throws, and does nothing in local demo mode (where the
 * data set is tiny) or before the migration has been applied.
 */
export async function pruneNotifications(
  options: { force?: boolean } = {},
): Promise<number> {
  if (!supabaseConfigured()) return 0;
  if (!options.force && Date.now() - lastRun < EVERY_MS) return 0;
  lastRun = Date.now();
  try {
    const { data, error } = await serviceClient().rpc(
      "prune_user_notifications",
      { retain_days: 30, max_per_user: 500 },
    );
    if (error) {
      console.error("prune_user_notifications failed", { code: error.code });
      return 0;
    }
    return Number(data) || 0;
  } catch {
    console.error("prune_user_notifications unavailable");
    return 0;
  }
}
