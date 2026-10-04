import "server-only";
import { readOperationalState } from "@/server/repository";
import { staleBotIds } from "@/lib/bot-sync";
import { syncAccountAllMetrics } from "./client";

// A bot that cannot be synced (lost credentials, Epic outage) is tried again
// after this long, not on every five-minute tick.
const RETRY_AFTER_MS = 30 * 60_000;
// Each scheduled run touches at most this many bots, so a slow Epic cannot
// hold up the rest of the worker.
const MAX_PER_RUN = 2;
const lastAttempt = new Map<string, number>();

/**
 * Keeps each gifting account's V-Bucks, gift history and friend list fresh
 * without anyone pressing Sync, so delivery estimates rest on recent numbers.
 * Never throws: a failed sync is logged and left for the next run.
 */
export async function syncStaleBots(now = Date.now()) {
  const synced: string[] = [],
    failed: string[] = [];
  try {
    const due = staleBotIds(await readOperationalState(), now)
      .filter((id) => now - (lastAttempt.get(id) ?? 0) >= RETRY_AFTER_MS)
      .slice(0, MAX_PER_RUN);
    for (const id of due) {
      lastAttempt.set(id, now);
      try {
        await syncAccountAllMetrics(id);
        synced.push(id);
      } catch (error) {
        failed.push(id);
        console.warn(
          `Scheduled sync of gifting account ${id} failed:`,
          error instanceof Error ? error.message : error,
        );
      }
    }
  } catch (error) {
    console.warn("Scheduled gifting-account sync skipped:", error);
  }
  return { synced, failed };
}
