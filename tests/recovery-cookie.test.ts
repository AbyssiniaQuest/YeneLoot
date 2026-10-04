import { createHmac } from "node:crypto";
import { describe, expect, it } from "vitest";
import {
  RECOVERY_TTL_MS,
  createRecoveryToken,
  verifyRecoveryToken,
} from "@/lib/recovery-cookie";

const sign = (payload: string) =>
  createHmac("sha256", "test-secret").update(payload).digest("base64url");
const user = "11111111-1111-1111-1111-111111111111";

describe("recovery cookie", () => {
  it("lasts 30 minutes from creation, not until the top of the hour", () => {
    expect(RECOVERY_TTL_MS).toBe(30 * 60 * 1000);
    // 10 minutes before the top of the hour: the old hourly scheme would
    // have expired this after 10 minutes.
    const now = Date.UTC(2026, 9, 5, 12, 50, 0);
    const token = createRecoveryToken(user, sign, now);
    expect(verifyRecoveryToken(token, user, sign, now)).toBe(true);
    expect(verifyRecoveryToken(token, user, sign, now + 15 * 60_000)).toBe(true);
    expect(verifyRecoveryToken(token, user, sign, now + 29 * 60_000 + 59_000)).toBe(true);
    expect(verifyRecoveryToken(token, user, sign, now + RECOVERY_TTL_MS)).toBe(false);
    expect(verifyRecoveryToken(token, user, sign, now + 31 * 60_000)).toBe(false);
  });
  it("is bound to the user", () => {
    const now = Date.now();
    const token = createRecoveryToken(user, sign, now);
    expect(verifyRecoveryToken(token, "someone-else", sign, now)).toBe(false);
  });
  it("rejects tampering, a forged expiry and malformed values", () => {
    const now = Date.now();
    const token = createRecoveryToken(user, sign, now);
    const [stamp, signature] = token.split(".");
    // Extending the expiry invalidates the signature.
    expect(
      verifyRecoveryToken(`${Number(stamp) + 3_600_000}.${signature}`, user, sign, now),
    ).toBe(false);
    expect(verifyRecoveryToken(`${stamp}.${signature}x`, user, sign, now)).toBe(false);
    expect(verifyRecoveryToken(`${stamp}.`, user, sign, now)).toBe(false);
    for (const bad of [undefined, null, "", "abc", ".sig", "12.sig", `${stamp}`])
      expect(verifyRecoveryToken(bad, user, sign, now)).toBe(false);
    // A token signed for a far-future expiry is refused even if the signature is valid.
    const far = now + 24 * 3_600_000;
    const forged = `${far}.${sign(`recovery:${user}:${far}`)}`;
    expect(verifyRecoveryToken(forged, user, sign, now)).toBe(false);
  });
});
