import "server-only";
import { createHash } from "node:crypto";
import { clientIp } from "./client-ip";
import { consumeRateLimit } from "./repository";

/** `[how many requests, window in seconds]` */
export type LimitRule = readonly [limit: number, windowSec: number];

export type LimitOptions = {
  /** Short name of the route, e.g. "profile". Becomes part of every counter key. */
  key: string;
  /** Signed-in person (customer or staff id). Needed for `perUser`. */
  userId?: string;
  /** Cap for one signed-in person, whatever address they use. */
  perUser?: LimitRule;
  /** Cap for one network address. Generous: many customers share one address. */
  perIp?: LimitRule;
  /**
   * Something the visitor typed (a username, a phone number). Counted together
   * with the address, so one visitor can never use up another visitor's
   * allowance by typing their name from a different address.
   */
  subject?: string;
  perSubject?: LimitRule;
  /**
   * Circuit breaker for the whole site, set far above real traffic. It is
   * checked last, so a flood from one address is stopped by `perIp` before it
   * can ever trip this for everybody else.
   */
  global?: LimitRule;
  /**
   * "db" (default) shares counters between servers; use it for writes.
   * "memory" is per server process and costs no database call; use it for
   * cheap public reads.
   */
  store?: "db" | "memory";
  /** Wording when the breaker (not a personal cap) trips. */
  busyMessage?: string;
};

/**
 * Thrown when a limit is hit. The message always contains "Too many" so that
 * `apiError` (src/server/http.ts) answers 429 even if the route does not know
 * about this class; `rateLimitResponse` adds the Retry-After header.
 */
export class RateLimitError extends Error {
  constructor(
    message: string,
    readonly retryAfterSec: number,
  ) {
    super(message);
    this.name = "RateLimitError";
  }
}

export const waitText = (seconds: number) =>
  seconds <= 90
    ? "about a minute"
    : seconds < 3600
      ? `about ${Math.ceil(seconds / 60)} minutes`
      : `about ${Math.ceil(seconds / 3600)} hour${seconds > 3600 * 1.5 ? "s" : ""}`;

export const BUSY_MESSAGE =
  "Too many people are using the store right now. Please try again in a minute.";

/** Counter keys never contain the raw address or the typed text. */
export const hashKey = (value: string) =>
  createHash("sha256").update(value.toLowerCase()).digest("hex").slice(0, 20);

/** The keys that `limitRequest` would count for this request (exported for tests). */
export function limitKeys(
  request: { headers: Headers },
  o: LimitOptions,
): { name: "ip" | "user" | "subject" | "global"; key: string; rule: LimitRule }[] {
  const ip = hashKey(clientIp(request)),
    keys: ReturnType<typeof limitKeys> = [];
  if (o.perIp) keys.push({ name: "ip", key: `${o.key}:ip:${ip}`, rule: o.perIp });
  if (o.perUser && o.userId)
    keys.push({
      name: "user",
      key: `${o.key}:user:${o.userId.slice(0, 80)}`,
      rule: o.perUser,
    });
  if (o.perSubject && o.subject)
    keys.push({
      name: "subject",
      key: `${o.key}:subject:${hashKey(o.subject.slice(0, 200))}:${ip}`,
      rule: o.perSubject,
    });
  if (o.global)
    keys.push({ name: "global", key: `${o.key}:global`, rule: o.global });
  return keys;
}

// --- in-process counters for the "memory" store ---------------------------
const MEMORY_MAX = 20000;
const memory = new Map<string, { count: number; resetsAt: number }>();
export const resetMemoryLimits = () => memory.clear();

function memoryConsume(key: string, [limit, windowSec]: LimitRule) {
  const now = Date.now(),
    saved = memory.get(key);
  if (!saved || saved.resetsAt <= now) {
    if (memory.size >= MEMORY_MAX) {
      for (const [k, v] of memory) if (v.resetsAt <= now) memory.delete(k);
      // Still full of live entries (a flood of distinct addresses): forget the
      // oldest tenth rather than grow without bound.
      if (memory.size >= MEMORY_MAX)
        for (const k of [...memory.keys()].slice(0, MEMORY_MAX / 10))
          memory.delete(k);
    }
    memory.set(key, { count: 1, resetsAt: now + windowSec * 1000 });
    return { ok: limit >= 1, retryAfterSec: windowSec };
  }
  saved.count++;
  return {
    ok: saved.count <= limit,
    retryAfterSec: Math.max(1, Math.ceil((saved.resetsAt - now) / 1000)),
  };
}

/**
 * Counts this request against every limit the route asked for and throws a
 * `RateLimitError` the first time one is exceeded.
 *
 *   await limitRequest(request, {
 *     key: "profile",
 *     userId: customer.id,
 *     perUser: [20, 600],
 *     perIp: [120, 600],
 *   });
 */
export async function limitRequest(
  request: { headers: Headers },
  options: LimitOptions,
): Promise<void> {
  for (const { name, key, rule } of limitKeys(request, options)) {
    const [, windowSec] = rule;
    if (options.store === "memory") {
      const result = memoryConsume(key, rule);
      if (!result.ok) throw denied(name, result.retryAfterSec, options);
      continue;
    }
    try {
      await consumeRateLimit(key, rule[0], windowSec * 1000);
    } catch {
      // The database counter says no (or could not be checked): the longest
      // the visitor can have to wait is one window.
      throw denied(name, windowSec, options);
    }
  }
}

function denied(
  name: "ip" | "user" | "subject" | "global",
  retryAfterSec: number,
  options: LimitOptions,
) {
  return new RateLimitError(
    name === "global"
      ? (options.busyMessage ?? BUSY_MESSAGE)
      : `Too many requests. Please try again in ${waitText(retryAfterSec)}.`,
    retryAfterSec,
  );
}

/** A 429 answer carrying `Retry-After`, or null if the error is something else. */
export function rateLimitResponse(error: unknown): Response | null {
  if (!(error instanceof RateLimitError)) return null;
  return Response.json(
    { error: error.message },
    {
      status: 429,
      headers: {
        "Retry-After": String(Math.max(1, Math.ceil(error.retryAfterSec))),
        "Cache-Control": "no-store",
      },
    },
  );
}

/**
 * For handlers that prefer a return value to a throw (public GET routes):
 * `const limited = await limitResponse(request, {...}); if (limited) return limited;`
 */
export async function limitResponse(
  request: { headers: Headers },
  options: LimitOptions,
): Promise<Response | null> {
  try {
    await limitRequest(request, options);
    return null;
  } catch (error) {
    const response = rateLimitResponse(error);
    if (response) return response;
    throw error;
  }
}
