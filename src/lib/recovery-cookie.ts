import { timingSafeEqual } from "node:crypto";

/** How long a password-recovery link keeps the "no current password" grace. */
export const RECOVERY_TTL_MS = 30 * 60 * 1000;
export const RECOVERY_COOKIE = "yl-recovery";

/**
 * The cookie value is `<expiresAtMs>.<signature>` where the signature covers
 * the user id and the expiry timestamp. `sign` is injected so this stays free
 * of server-only imports.
 */
export function recoveryPayload(authUserId: string, expiresAt: number) {
  return `recovery:${authUserId}:${expiresAt}`;
}

export function createRecoveryToken(
  authUserId: string,
  sign: (payload: string) => string,
  now = Date.now(),
) {
  const expiresAt = now + RECOVERY_TTL_MS;
  return `${expiresAt}.${sign(recoveryPayload(authUserId, expiresAt))}`;
}

function safeEqual(a: string, b: string) {
  const left = Buffer.from(a),
    right = Buffer.from(b);
  return left.length === right.length && timingSafeEqual(left, right);
}

export function verifyRecoveryToken(
  token: string | null | undefined,
  authUserId: string,
  sign: (payload: string) => string,
  now = Date.now(),
) {
  if (!token) return false;
  const dot = token.indexOf(".");
  if (dot < 1) return false;
  const stamp = token.slice(0, dot),
    signature = token.slice(dot + 1);
  if (!/^\d{10,16}$/.test(stamp)) return false;
  const expiresAt = Number(stamp);
  if (!(expiresAt > now) || expiresAt - now > RECOVERY_TTL_MS) return false;
  return safeEqual(sign(recoveryPayload(authUserId, expiresAt)), signature);
}
