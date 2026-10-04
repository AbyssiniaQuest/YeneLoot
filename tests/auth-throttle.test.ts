import { describe, expect, it } from "vitest";
import { lockSeconds } from "../src/server/auth-throttle";
import {
  RateLimitedError,
  rateLimitMessage,
  waitPhrase,
} from "@/lib/app-errors";

describe("failure limiter", () => {
  const now = 1_000_000;
  it("is open below the limit and for missing or expired entries", () => {
    expect(lockSeconds(null, 8, now)).toBe(0);
    expect(lockSeconds({ count: 7, resets: now + 600_000 }, 8, now)).toBe(0);
    expect(lockSeconds({ count: 50, resets: now - 1 }, 8, now)).toBe(0);
  });
  it("blocks at the limit until the window resets", () => {
    expect(lockSeconds({ count: 8, resets: now + 5 * 60_000 }, 8, now)).toBe(300);
    expect(lockSeconds({ count: 30, resets: now + 90_500 }, 8, now)).toBe(91);
    expect(lockSeconds({ count: 8, resets: now + 100 }, 8, now)).toBe(1);
  });
  it("words the wait in minutes and sets Retry-After seconds", () => {
    expect(waitPhrase(30)).toBe("1 minute");
    expect(waitPhrase(60)).toBe("1 minute");
    expect(waitPhrase(61)).toBe("2 minutes");
    expect(waitPhrase(15 * 60)).toBe("15 minutes");
    expect(waitPhrase(3 * 3600)).toBe("about 3 hours");
    expect(rateLimitMessage(7 * 60)).toBe("Too many attempts. Try again in 7 minutes.");
    const error = new RateLimitedError(420.2);
    expect(error.retryAfterSeconds).toBe(421);
    expect(error.message).toContain("Try again in 8 minutes");
  });
});
