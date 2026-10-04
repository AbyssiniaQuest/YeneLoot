import { describe, it, expect } from "vitest";
import { clientIp } from "../src/server/client-ip";

const req = (h: Record<string, string>) => ({ headers: new Headers(h) });

describe("clientIp", () => {
  it("prefers x-real-ip", () => {
    expect(clientIp(req({ "x-real-ip": "1.2.3.4", "x-forwarded-for": "9.9.9.9, 5.6.7.8" }))).toBe("1.2.3.4");
  });
  it("uses the last forwarded hop, never the first one a visitor can write", () => {
    expect(clientIp(req({ "x-forwarded-for": "6.6.6.6, 5.6.7.8" }))).toBe("5.6.7.8");
  });
  it("falls back to a shared key when nothing is sent", () => {
    expect(clientIp(req({}))).toBe("local");
  });
});
