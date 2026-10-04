import { describe, expect, it, vi } from "vitest";

const { signOut, consume } = vi.hoisted(() => ({
  signOut: vi.fn(async () => ({})),
  consume: vi.fn(async (..._args: unknown[]) => undefined),
}));
vi.mock("next/headers", () => ({ cookies: async () => ({ set: () => undefined }) }));
vi.mock("../src/server/auth", () => ({
  assertOrigin: () => undefined,
  localCredentials: () => ({ email: "", password: "" }),
  sameSecret: () => false,
  sign: () => "",
  authClient: async () => ({
    auth: {
      signInWithPassword: async ({ email }: { email: string }) =>
        email.startsWith("wrong")
          ? { data: { user: null }, error: new Error("bad") }
          : { data: { user: { id: email.startsWith("staff") ? "staff-1" : "customer-1" } }, error: null },
      signOut,
    },
  }),
}));
vi.mock("../src/server/repository", () => ({
  isDemo: () => false,
  consumeRateLimit: consume,
  peekRateLimits: async () => new Map(),
  readOperationalState: async () => ({ staff: [{ id: "staff-1", isActive: true }] }),
}));
import { POST } from "../src/app/api/auth/login/route";

const login = (email: string) =>
  POST(
    new Request("http://localhost/api/auth/login", {
      method: "POST",
      headers: { "x-real-ip": "1.2.3.4" },
      body: JSON.stringify({ email, password: "pw" }),
    }),
  );

describe("admin login answers", () => {
  it("gives a customer account the same message as a wrong password, and signs it out", async () => {
    const wrong = await login("wrong@example.com"),
      customer = await login("customer@example.com");
    expect(customer.status).toBe(wrong.status);
    expect(await customer.json()).toEqual(await wrong.json());
    expect(signOut).toHaveBeenCalledTimes(1);
  });

  it("counts both as failures but a real staff sign-in is not counted", async () => {
    consume.mockClear();
    await login("customer@example.com");
    const failureCalls = consume.mock.calls.length;
    expect(failureCalls).toBe(3 + 1); // three failure counters + the burst cap
    consume.mockClear();
    const ok = await login("staff@example.com");
    expect(ok.status).toBe(200);
    expect(ok.headers.get("Cache-Control")).toBe("no-store");
    expect(consume.mock.calls.map((c) => String(c[0]).split(":")[0])).toEqual(
      ["login", "login-ok"],
    );
  });
});
