import "server-only";
import { isDemo, consumeRateLimit, serviceClient } from "./repository";
import { RateLimitedError } from "@/lib/app-errors";

/**
 * Failure-counting limiter for the customer auth route, built on top of the
 * existing `consume_rate_limit` buckets without changing them:
 *
 * - `recordHit` adds one to a bucket (through consumeRateLimit as-is).
 * - `lockedForSeconds` reads the bucket WITHOUT adding to it, so successful
 *   requests are never counted: callers peek first, then record only failures.
 *
 * Demo mode (no Supabase) keeps its buckets in memory; it is a single local
 * process, so that is equivalent.
 */
export type Bucket = { key: string; limit: number; windowMs: number };
type Entry = { count: number; resets: number };

const memory: Map<string, Entry> = ((
  globalThis as unknown as { __ylAuthThrottle?: Map<string, Entry> }
).__ylAuthThrottle ??= new Map());

/** Seconds a bucket still blocks for, given its stored entry. 0 = open. */
export function lockSeconds(
  entry: Entry | null | undefined,
  limit: number,
  now = Date.now(),
) {
  if (!entry || entry.resets <= now || entry.count < limit) return 0;
  return Math.max(1, Math.ceil((entry.resets - now) / 1000));
}

async function readEntry(key: string): Promise<Entry | null> {
  if (isDemo()) {
    const entry = memory.get(key);
    if (entry && entry.resets <= Date.now()) {
      memory.delete(key);
      return null;
    }
    return entry ?? null;
  }
  try {
    const { data, error } = await serviceClient()
      .from("rate_limits")
      .select("count,resets_at")
      .eq("key", key)
      .maybeSingle();
    if (error || !data) return null;
    const resets = Date.parse(String(data.resets_at));
    return Number.isFinite(resets)
      ? { count: Number(data.count) || 0, resets }
      : null;
  } catch {
    // A failed peek must not lock everyone out; recording still happens.
    return null;
  }
}

/** Longest remaining block among the buckets (seconds), without counting. */
export async function lockedForSeconds(buckets: Bucket[]) {
  const entries = await Promise.all(buckets.map((b) => readEntry(b.key)));
  return Math.max(
    0,
    ...buckets.map((b, i) => lockSeconds(entries[i], b.limit)),
  );
}

/** Throws RateLimitedError when any bucket is already at its limit. */
export async function assertNotLocked(buckets: Bucket[]) {
  const seconds = await lockedForSeconds(buckets);
  if (seconds > 0) throw new RateLimitedError(seconds);
}

/** Adds one hit to each bucket. Never throws: recording is best effort. */
export async function recordHits(buckets: Bucket[]) {
  await Promise.all(
    buckets.map(async ({ key, limit, windowMs }) => {
      try {
        if (isDemo()) {
          const now = Date.now(),
            entry = memory.get(key);
          if (!entry || entry.resets <= now)
            memory.set(key, { count: 1, resets: now + windowMs });
          else entry.count++;
          return;
        }
        // consumeRateLimit throws once the bucket is over its limit; we are
        // only recording here, so that is not an error.
        await consumeRateLimit(key, limit, windowMs);
      } catch {
        /* over the limit, or the limiter is unavailable */
      }
    }),
  );
}

/**
 * For actions that always count (sending email): refuse when a bucket is
 * full, otherwise count this attempt.
 */
export async function takeHits(buckets: Bucket[]) {
  await assertNotLocked(buckets);
  await recordHits(buckets);
}
