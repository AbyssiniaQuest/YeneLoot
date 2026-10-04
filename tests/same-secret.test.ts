import { describe, expect, it, vi } from "vitest";

vi.mock("next/headers", () => ({ cookies: async () => ({ get: () => undefined }) }));
import { sameSecret } from "../src/server/auth";

describe("sameSecret", () => {
  it("is true only for identical secrets", () => {
    expect(sameSecret("a-very-long-worker-secret", "a-very-long-worker-secret")).toBe(true);
    expect(sameSecret("a-very-long-worker-secret", "a-very-long-worker-secreT")).toBe(false);
    expect(sameSecret("abc", "abcd")).toBe(false);
    expect(sameSecret("abcd", "abc")).toBe(false);
    expect(sameSecret("secret", "")).toBe(false);
    expect(sameSecret("", "secret")).toBe(false);
    expect(sameSecret("", "")).toBe(true);
  });

  it("handles unicode and very different lengths without throwing", () => {
    expect(sameSecret("pässwörd-ß-€", "pässwörd-ß-€")).toBe(true);
    expect(sameSecret("pässwörd-ß-€", "passwort")).toBe(false);
    expect(sameSecret("x".repeat(100_000), "x".repeat(100_000))).toBe(true);
    expect(sameSecret("x".repeat(100_000), "x")).toBe(false);
  });

  it("is cheap enough for unauthenticated requests (no password hash)", () => {
    const started = performance.now();
    for (let i = 0; i < 200; i++) sameSecret("w".repeat(48), `guess-${i}`);
    // The previous scrypt implementation took ~77 ms per call (>15 s here).
    expect(performance.now() - started).toBeLessThan(500);
  });
});
