import { afterEach, describe, expect, it, vi } from "vitest";

async function load(url?: string) {
  vi.resetModules();
  if (url === undefined) vi.stubEnv("NEXT_PUBLIC_SUPABASE_URL", "");
  else vi.stubEnv("NEXT_PUBLIC_SUPABASE_URL", url);
  const config = (await import("../next.config")).default;
  const [group] = await config.headers!();
  const headers = Object.fromEntries(group.headers.map((h) => [h.key, h.value]));
  return { config, headers };
}
afterEach(() => vi.unstubAllEnvs());

describe("security headers", () => {
  it("sets HSTS (no preload), COOP and a broader Permissions-Policy", async () => {
    const { headers } = await load("https://abcdefgh.supabase.co");
    expect(headers["Strict-Transport-Security"]).toBe(
      "max-age=31536000; includeSubDomains",
    );
    expect(headers["Cross-Origin-Opener-Policy"]).toBe("same-origin-allow-popups");
    for (const feature of [
      "camera=()",
      "microphone=()",
      "geolocation=()",
      "payment=()",
      "usb=()",
      "interest-cohort=()",
    ])
      expect(headers["Permissions-Policy"]).toContain(feature);
  });

  it("narrows connect-src to the configured Supabase host", async () => {
    const { headers } = await load("https://abcdefgh.supabase.co");
    const csp = headers["Content-Security-Policy"];
    expect(csp).toContain(
      "connect-src 'self' https://abcdefgh.supabase.co wss://abcdefgh.supabase.co;",
    );
    expect(csp).not.toContain("*.supabase.co");
    // Not converted to nonces; images may still come from any https host.
    expect(csp).toContain("img-src 'self' https: data: blob:");
    expect(csp).toContain("'unsafe-inline'");
  });

  it("falls back to the wildcard only when the variable is unset or invalid", async () => {
    for (const value of [undefined, "", "not a url"]) {
      const { headers } = await load(value);
      expect(headers["Content-Security-Policy"]).toContain(
        "https://*.supabase.co wss://*.supabase.co",
      );
    }
  });

  it("no longer lets next/image optimize arbitrary supabase.co hosts", async () => {
    const { config } = await load("https://abcdefgh.supabase.co");
    const hosts = config.images!.remotePatterns!.map((p) => (p as { hostname: string }).hostname);
    expect(hosts.some((h) => h.includes("supabase"))).toBe(false);
    expect(hosts).toContain("cdn1.epicgames.com");
  });
});
