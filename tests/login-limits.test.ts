import { describe, expect, it } from "vitest";
import {
  ACCOUNT_FAILURES,
  IP_FAILURES,
  PAIR_FAILURES,
  lockedForSeconds,
  type Counters,
  type LoginKeys,
} from "../src/server/login-limits";

const keys: LoginKeys = {
  pair: "pair",
  ip: "ip",
  account: "account",
  known: "known",
};
const row = (count: number, resetsInMs = 600_000) => ({ count, resetsInMs });
const counters = (entries: Record<string, ReturnType<typeof row>>): Counters =>
  new Map(Object.entries(entries));

describe("admin login failure caps", () => {
  it("allows a fresh visitor and counts nothing before the caps", () => {
    expect(lockedForSeconds(counters({}), keys)).toBe(0);
    expect(
      lockedForSeconds(
        counters({
          pair: row(PAIR_FAILURES - 1),
          ip: row(IP_FAILURES - 1),
          account: row(ACCOUNT_FAILURES - 1),
        }),
        keys,
      ),
    ).toBe(0);
  });

  it("locks an account from one address after 10 failures and says how long", () => {
    expect(
      lockedForSeconds(counters({ pair: row(PAIR_FAILURES, 125_000) }), keys),
    ).toBe(125);
  });

  it("an attacker's failures from other addresses do not lock the admin's usual address", () => {
    // Attacker burnt the all-addresses cap for the account; the admin's own
    // address has its own clean counters and a remembered successful sign-in.
    const attack = {
      account: row(ACCOUNT_FAILURES + 20),
      known: row(3, 5 * 86_400_000),
    };
    expect(lockedForSeconds(counters(attack), keys)).toBe(0);
    // The attacker's address (no remembered sign-in) is locked.
    expect(
      lockedForSeconds(counters({ account: row(ACCOUNT_FAILURES, 1_800_000) }), keys),
    ).toBe(1800);
  });

  it("a rotating attacker is slowed by the per-account cap", () => {
    expect(
      lockedForSeconds(counters({ account: row(ACCOUNT_FAILURES, 3_000_000) }), keys),
    ).toBe(3000);
  });

  it("one address spraying many accounts is stopped by the per-address cap", () => {
    expect(lockedForSeconds(counters({ ip: row(IP_FAILURES, 60_000) }), keys)).toBe(60);
    // ... and a remembered address does not excuse the per-address cap
    expect(
      lockedForSeconds(
        counters({ ip: row(IP_FAILURES, 60_000), known: row(1) }),
        keys,
      ),
    ).toBe(60);
  });

  it("reports the longest wait when several caps are full", () => {
    expect(
      lockedForSeconds(
        counters({
          pair: row(PAIR_FAILURES, 10_000),
          ip: row(IP_FAILURES, 90_000),
        }),
        keys,
      ),
    ).toBe(90);
  });
});
