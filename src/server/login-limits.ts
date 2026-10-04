// Failed-sign-in caps for the admin login (src/app/api/auth/login/route.ts).
// Only FAILED sign-ins are counted. Three counters, so nobody can lock the
// admin out from somewhere else, yet an attacker who rotates addresses is
// still slowed down:
//  - this account from this address: the everyday guard, 10 per 15 minutes;
//  - this address, any account: 60 per 15 minutes (stops one source spraying);
//  - this account from anywhere: 30 per hour. It does NOT apply to an address
//    the account has signed in from during the last 14 days, so failures made
//    by an attacker elsewhere cannot lock out the admin's usual address.
export const PAIR_FAILURES = 10;
export const PAIR_WINDOW_MS = 15 * 60_000;
export const IP_FAILURES = 60;
export const IP_WINDOW_MS = 15 * 60_000;
export const ACCOUNT_FAILURES = 30;
export const ACCOUNT_WINDOW_MS = 60 * 60_000;
// Must stay below 2^31 ms (the database function takes an integer).
export const KNOWN_ADDRESS_MS = 14 * 86_400_000;

export type LoginKeys = {
  /** failures of this account from this address */
  pair: string;
  /** failures from this address, any account */
  ip: string;
  /** failures of this account, any address */
  account: string;
  /** marker: this account has signed in from this address */
  known: string;
};

export type Counters = Map<string, { count: number; resetsInMs: number }>;

/**
 * Seconds the visitor has to wait, or 0 if no failure cap is full. When several
 * caps are full the longest wait is returned.
 */
export function lockedForSeconds(found: Counters, keys: LoginKeys) {
  const waits: number[] = [],
    check = (key: string, cap: number) => {
      const row = found.get(key);
      if (row && row.count >= cap) waits.push(row.resetsInMs);
    };
  check(keys.pair, PAIR_FAILURES);
  check(keys.ip, IP_FAILURES);
  if (!found.has(keys.known)) check(keys.account, ACCOUNT_FAILURES);
  return waits.length ? Math.ceil(Math.max(...waits) / 1000) : 0;
}
