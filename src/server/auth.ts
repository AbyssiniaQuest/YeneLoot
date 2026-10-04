import "server-only";
import { cookies } from "next/headers";
import { createServerClient } from "@supabase/ssr";
import {
  createHash,
  createHmac,
  randomBytes,
  timingSafeEqual,
} from "node:crypto";
import { existsSync, readFileSync, mkdirSync, writeFileSync } from "node:fs";
import path from "node:path";
import { isDemo, readState, serviceClient } from "./repository";
import { assertPermission, type Permission } from "@/lib/permissions";
import { supabaseCookieOptions } from "@/lib/session-cookies";
export function localCredentials() {
  const directory = process.env.DATA_DIR ?? path.join(process.cwd(), ".data");
  mkdirSync(directory, { recursive: true });
  const filename = path.join(directory, "dev-admin.json");
  if (!existsSync(filename))
    writeFileSync(
      filename,
      JSON.stringify(
        {
          email: process.env.DEV_ADMIN_EMAIL || "admin@yeneloot.local",
          password:
            process.env.DEV_ADMIN_PASSWORD ||
            randomBytes(18).toString("base64url"),
          secret: randomBytes(48).toString("hex"),
        },
        null,
        2,
      ),
      { mode: 0o600, flag: "wx" },
    );
  return JSON.parse(readFileSync(filename, "utf8")) as {
    email: string;
    password: string;
    secret: string;
  };
}
export function sessionSecret() {
  if (process.env.SESSION_SECRET) return process.env.SESSION_SECRET;
  if (isDemo()) return localCredentials().secret;
  throw new Error("SESSION_SECRET must be configured");
}
export const sign = (payload: string) =>
  createHmac("sha256", sessionSecret()).update(payload).digest("base64url");
// Constant-time comparison of two secrets. Both sides are hashed first so the
// buffers always have the same length (timingSafeEqual requires it and a
// length difference must not leak), which costs microseconds, unlike a
// password hash: this runs on unauthenticated requests.
export function sameSecret(a: string, b: string) {
  const av = createHash("sha256").update(a, "utf8").digest(),
    bv = createHash("sha256").update(b, "utf8").digest();
  return timingSafeEqual(av, bv);
}
export async function authClient() {
  const store = await cookies();
  return createServerClient(
    process.env.NEXT_PUBLIC_SUPABASE_URL!,
    process.env.NEXT_PUBLIC_SUPABASE_ANON_KEY!,
    {
      cookieOptions: supabaseCookieOptions(),
      cookies: {
        getAll: () => store.getAll(),
        setAll: (values) => {
          try {
            values.forEach(({ name, value, options }) =>
              store.set(name, value, options),
            );
          } catch {
            /* Server Components cannot write cookies. Proxy refreshes sessions. */
          }
        },
      },
    },
  );
}
export async function currentAdmin() {
  let id: string | undefined;
  if (isDemo()) {
    const token = (await cookies()).get("yl-admin")?.value;
    if (!token) return null;
    const [payload, signature] = token.split(".");
    if (!signature || !sameSecret(sign(payload), signature)) return null;
    try {
      const session = JSON.parse(
        Buffer.from(payload, "base64url").toString(),
      ) as { id: string; expires: number };
      if (session.expires < Date.now()) return null;
      id = session.id;
    } catch {
      return null;
    }
  } else {
    const { data, error } = await (await authClient()).auth.getUser();
    if (error || !data.user) return null;
    id = data.user.id;
  }
  if (!isDemo()) {
    const { data, error } = await serviceClient()
      .from("staff")
      .select("data")
      .eq("id", id!)
      .maybeSingle();
    if (error) throw new Error("Staff profile temporarily unavailable");
    return data?.data?.isActive
      ? (data.data as import("@/lib/types").Staff)
      : null;
  }
  return (
    (await readState()).staff.find((s) => s.id === id && s.isActive) ?? null
  );
}
export async function requireAdmin(permission?: Permission) {
  const admin = await currentAdmin();
  if (!admin) throw new Error("Unauthorized");
  if (permission) assertPermission(admin.role, permission);
  return admin;
}
export function assertOrigin(request: Request) {
  const expected = new URL(process.env.APP_URL || "http://localhost:3000");
  const supplied = request.headers.get("origin");
  if (!supplied) throw new Error("Forbidden: missing request origin");
  const actual = new URL(supplied);
  const loopback = (h: string) =>
    ["localhost", "127.0.0.1", "[::1]"].includes(h);
  const localMatch =
    isDemo() &&
    loopback(actual.hostname) &&
    loopback(expected.hostname) &&
    actual.port === expected.port;
  if (actual.origin !== expected.origin && !localMatch)
    throw new Error("Forbidden: request origin mismatch");
  if (isDemo() && !loopback(actual.hostname))
    throw new Error("Development mode only accepts local requests");
}
