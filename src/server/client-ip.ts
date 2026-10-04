/**
 * The address of the visitor, for rate limits.
 *
 * Never trust the first `x-forwarded-for` entry: a visitor can send their own
 * header and the first hop is whatever they wrote. We prefer `x-real-ip`
 * (set by the hosting proxy) and otherwise the LAST forwarded entry, which is
 * the one our own proxy appended. If the proxy overwrites the header, the last
 * entry is also the only one, so this is correct in both cases.
 */
const clean = (value: string | null | undefined) =>
  (value ?? "").trim().slice(0, 64);

export function clientIp(request: { headers: Headers }): string {
  const real = clean(request.headers.get("x-real-ip"));
  if (real) return real;
  const forwarded = (request.headers.get("x-forwarded-for") ?? "")
    .split(",")
    .map(clean)
    .filter(Boolean);
  return forwarded.at(-1) || "local";
}
