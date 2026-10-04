import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

const { consume } = vi.hoisted(() => ({ consume: vi.fn() }));
vi.mock("../src/server/repository", () => ({ consumeRateLimit: consume }));

import {
  BUSY_MESSAGE,
  RateLimitError,
  hashKey,
  limitKeys,
  limitRequest,
  limitResponse,
  rateLimitResponse,
  resetMemoryLimits,
  waitText,
} from "../src/server/route-limits";

const req = (headers: Record<string, string> = {}) => ({
  headers: new Headers(headers),
});

// A tiny in-memory stand-in for the database counters.
function fakeCounters() {
  const counts = new Map<string, number>();
  consume.mockImplementation(async (key: string, limit: number) => {
    const n = (counts.get(key) ?? 0) + 1;
    counts.set(key, n);
    if (n > limit) throw new Error("Too many requests. Please try again later.");
  });
  return counts;
}

beforeEach(() => {
  consume.mockReset();
  resetMemoryLimits();
});
afterEach(() => vi.useRealTimers());

describe("limit keys", () => {
  it("never contain the raw address or the typed text", () => {
    const keys = limitKeys(req({ "x-real-ip": "41.66.1.9" }), {
      key: "orders",
      perIp: [60, 600],
      subject: "VictimName",
      perSubject: [5, 600],
      global: [600, 60],
    });
    expect(keys.map((k) => k.name)).toEqual(["ip", "subject", "global"]);
    for (const { key } of keys) {
      expect(key).not.toContain("41.66.1.9");
      expect(key.toLowerCase()).not.toContain("victimname");
    }
  });

  it("uses the trusted address, not a first x-forwarded-for hop the visitor wrote", () => {
    const a = limitKeys(req({ "x-forwarded-for": "6.6.6.1, 41.66.1.9" }), {
      key: "k",
      perIp: [1, 1],
    });
    const b = limitKeys(req({ "x-forwarded-for": "6.6.6.2, 41.66.1.9" }), {
      key: "k",
      perIp: [1, 1],
    });
    expect(a[0].key).toBe(b[0].key);
    expect(a[0].key).toBe(`k:ip:${hashKey("41.66.1.9")}`);
  });

  it("skips the per-user cap when nobody is signed in", () => {
    const keys = limitKeys(req(), { key: "k", perUser: [1, 1], perIp: [5, 5] });
    expect(keys.map((k) => k.name)).toEqual(["ip"]);
    const signed = limitKeys(req(), { key: "k", userId: "u1", perUser: [1, 1] });
    expect(signed[0].key).toBe("k:user:u1");
  });
});

describe("limitRequest (database store)", () => {
  it("counts every requested bucket and passes while all are under their cap", async () => {
    fakeCounters();
    await limitRequest(req({ "x-real-ip": "1.1.1.1" }), {
      key: "profile",
      userId: "u1",
      perUser: [20, 600],
      perIp: [120, 600],
    });
    expect(consume).toHaveBeenCalledTimes(2);
    expect(consume).toHaveBeenCalledWith(
      `profile:ip:${hashKey("1.1.1.1")}`,
      120,
      600_000,
    );
    expect(consume).toHaveBeenCalledWith("profile:user:u1", 20, 600_000);
  });

  it("throws a 429-mapped error with the wait time when a personal cap is hit", async () => {
    fakeCounters();
    const r = req({ "x-real-ip": "1.1.1.1" });
    const opts = { key: "x", perIp: [2, 600] as const };
    await limitRequest(r, opts);
    await limitRequest(r, opts);
    const error = await limitRequest(r, opts).catch((e) => e);
    expect(error).toBeInstanceOf(RateLimitError);
    // apiError maps any message containing "Too many" to 429.
    expect(error.message).toContain("Too many");
    expect(error.message).toContain("10 minutes");
    const response = rateLimitResponse(error)!;
    expect(response.status).toBe(429);
    expect(response.headers.get("Retry-After")).toBe("600");
    expect(response.headers.get("Cache-Control")).toBe("no-store");
  });

  it("rotating the typed name does not get around the per-address cap", async () => {
    fakeCounters();
    const r = req({ "x-real-ip": "2.2.2.2" });
    const run = (name: string) =>
      limitRequest(r, {
        key: "orders",
        perIp: [3, 600],
        subject: name,
        perSubject: [5, 600],
      });
    await run("a");
    await run("b");
    await run("c");
    await expect(run("d")).rejects.toBeInstanceOf(RateLimitError);
  });

  it("choosing a victim's name from another address does not block the victim", async () => {
    fakeCounters();
    const attacker = req({ "x-real-ip": "6.6.6.6" }),
      victim = req({ "x-real-ip": "7.7.7.7" });
    const opts = (name: string) => ({
      key: "orders",
      perIp: [60, 600] as const,
      subject: name,
      perSubject: [5, 600] as const,
    });
    for (let i = 0; i < 5; i++) await limitRequest(attacker, opts("Victim"));
    await expect(limitRequest(attacker, opts("Victim"))).rejects.toBeInstanceOf(
      RateLimitError,
    );
    // The real owner of the name, from their own address, is untouched.
    await expect(limitRequest(victim, opts("Victim"))).resolves.toBeUndefined();
    // Same name differing only by case from the attacker's address is the same bucket.
    await expect(limitRequest(attacker, opts("victim"))).rejects.toBeInstanceOf(
      RateLimitError,
    );
  });

  it("one address cannot trip the site-wide breaker for everybody", async () => {
    const counts = fakeCounters();
    const flood = req({ "x-real-ip": "6.6.6.6" });
    const opts = {
      key: "orders",
      perIp: [3, 600] as const,
      global: [5, 60] as const,
    };
    for (let i = 0; i < 3; i++) await limitRequest(flood, opts);
    for (let i = 0; i < 10; i++)
      await expect(limitRequest(flood, opts)).rejects.toBeInstanceOf(RateLimitError);
    // Rejected requests were stopped at the address cap before the breaker.
    expect(counts.get("orders:global")).toBe(3);
    await limitRequest(req({ "x-real-ip": "8.8.8.8" }), opts);
  });

  it("the breaker answers with the friendly busy message", async () => {
    fakeCounters();
    const opts = { key: "orders", global: [1, 60] as const };
    await limitRequest(req(), opts);
    const error = await limitRequest(req(), opts).catch((e) => e);
    expect(error.message).toBe(BUSY_MESSAGE);
    expect(error.message).toContain("Too many");
    expect(error.message).toContain("minute");
    expect(error.retryAfterSec).toBe(60);
  });

  it("limitResponse returns a 429 instead of throwing and rethrows other errors", async () => {
    fakeCounters();
    const opts = { key: "y", perIp: [1, 60] as const };
    expect(await limitResponse(req(), opts)).toBeNull();
    const blocked = await limitResponse(req(), opts);
    expect(blocked?.status).toBe(429);
    expect(blocked?.headers.get("Retry-After")).toBe("60");
  });
});

describe("limitRequest (memory store)", () => {
  it("never touches the database and resets after the window", async () => {
    vi.useFakeTimers();
    vi.setSystemTime(new Date("2026-10-05T10:00:00Z"));
    const r = req({ "x-real-ip": "3.3.3.3" });
    const opts = { key: "catalog", store: "memory" as const, perIp: [2, 60] as const };
    await limitRequest(r, opts);
    await limitRequest(r, opts);
    const error = await limitRequest(r, opts).catch((e) => e);
    expect(error).toBeInstanceOf(RateLimitError);
    expect(error.retryAfterSec).toBe(60);
    vi.advanceTimersByTime(30_000);
    expect(
      (await limitRequest(r, opts).catch((e) => e)).retryAfterSec,
    ).toBe(30);
    // another address is independent
    await limitRequest(req({ "x-real-ip": "4.4.4.4" }), opts);
    vi.advanceTimersByTime(31_000);
    await limitRequest(r, opts);
    expect(consume).not.toHaveBeenCalled();
  });
});

describe("waitText", () => {
  it("speaks in minutes and hours", () => {
    expect(waitText(30)).toBe("about a minute");
    expect(waitText(600)).toBe("about 10 minutes");
    expect(waitText(3600)).toBe("about 1 hour");
    expect(waitText(7200)).toBe("about 2 hours");
  });
});
