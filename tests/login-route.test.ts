import { afterAll, beforeAll, beforeEach, describe, expect, it, vi } from "vitest";
import { DatabaseSync } from "node:sqlite";
import { mkdtempSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import path from "node:path";

vi.mock("next/headers", () => ({
  cookies: async () => ({ set: () => undefined }),
}));

const directory = mkdtempSync(path.join(tmpdir(), "yl-login-"));
process.env.DATA_DIR = directory;
process.env.APP_URL = "http://localhost:3000";
process.env.DEV_ADMIN_EMAIL = "admin@yeneloot.local";
process.env.DEV_ADMIN_PASSWORD = "correct-horse-battery";
process.env.NEXT_PUBLIC_SUPABASE_URL = "";
process.env.SUPABASE_SERVICE_ROLE_KEY = "";

let POST: typeof import("../src/app/api/auth/login/route").POST;
beforeAll(async () => {
  ({ POST } = await import("../src/app/api/auth/login/route"));
});
afterAll(() => rmSync(directory, { recursive: true, force: true }));
// Every test starts with empty counters.
beforeEach(() => {
  const db = new DatabaseSync(path.join(directory, "yeneloot.sqlite"));
  try {
    db.exec("DELETE FROM rate_limits");
  } catch {
    // the table does not exist before the first request
  } finally {
    db.close();
  }
});

const attempt = (ip: string, password: string, email = "admin@yeneloot.local") =>
  POST(
    new Request("http://localhost:3000/api/auth/login", {
      method: "POST",
      headers: {
        origin: "http://localhost:3000",
        "content-type": "application/json",
        "x-real-ip": ip,
      },
      body: JSON.stringify({ email, password }),
    }),
  );

describe("admin login in demo mode", () => {
  it("answers success with no-store and a failure with the same wording", async () => {
    const ok = await attempt("10.0.0.1", "correct-horse-battery");
    expect(ok.status).toBe(200);
    expect(ok.headers.get("Cache-Control")).toBe("no-store");
    const bad = await attempt("10.0.0.2", "wrong");
    expect(bad.status).toBe(400);
    expect(bad.headers.get("Cache-Control")).toBe("no-store");
    expect((await bad.json()).error).toBe("Invalid email or password");
  });

  it("counts only failures: many good sign-ins never lock anybody", async () => {
    for (let i = 0; i < 15; i++)
      expect((await attempt("10.0.0.3", "correct-horse-battery")).status).toBe(200);
  });

  it("locks one account from one address after 10 failures, with Retry-After and the wait in the message", async () => {
    for (let i = 0; i < 10; i++)
      expect((await attempt("10.0.1.1", "nope")).status).toBe(400);
    const locked = await attempt("10.0.1.1", "nope");
    expect(locked.status).toBe(429);
    expect(locked.headers.get("Cache-Control")).toBe("no-store");
    const wait = Number(locked.headers.get("Retry-After"));
    expect(wait).toBeGreaterThan(800);
    expect(wait).toBeLessThanOrEqual(900);
    expect((await locked.json()).error).toMatch(/Too many failed sign-in attempts.*minutes/);
    // even the right password is refused while locked, from that address
    expect((await attempt("10.0.1.1", "correct-horse-battery")).status).toBe(429);
    // ... but the admin on a different address is not locked by those failures
    expect((await attempt("10.0.1.2", "correct-horse-battery")).status).toBe(200);
  });

  it("an attacker rotating addresses is slowed by the per-account cap, but the admin's remembered address still works", async () => {
    // the admin signs in successfully once from their usual address
    expect((await attempt("10.0.2.250", "correct-horse-battery")).status).toBe(200);
    // an attacker tries 30 failures from 30 different addresses
    for (let i = 0; i < 30; i++)
      expect((await attempt(`10.0.2.${i}`, "guess")).status).toBe(400);
    // a brand new address is now refused, even with the right password
    expect((await attempt("10.0.2.200", "correct-horse-battery")).status).toBe(429);
    // the admin's usual address is not
    expect((await attempt("10.0.2.250", "correct-horse-battery")).status).toBe(200);
  });

  it("failures against one account do not lock another account", async () => {
    for (let i = 0; i < 10; i++) await attempt("10.0.3.1", "x", "someone@else.test");
    expect((await attempt("10.0.3.1", "x", "someone@else.test")).status).toBe(429);
    expect((await attempt("10.0.3.1", "correct-horse-battery")).status).toBe(200);
  });
});
