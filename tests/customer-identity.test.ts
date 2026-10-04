import { describe, expect, it } from "vitest";
import {
  displayNameFor,
  generateUsernameForEmail,
  isGeneratedLoginEmail,
  pickUsername,
  safeNext,
  sanitizeUsernameBase,
  usernameBase,
} from "@/lib/customer-identity";

const valid = /^[a-z][a-z0-9_]{2,23}$/;
const fixed = (n: number) => () => n;

describe("customer identity helpers", () => {
  it("uses the email prefix as the username base", () => {
    expect(usernameBase("abyquest01@gmail.com", "Aby Quest")).toBe("abyquest01");
    expect(usernameBase("Yosef.Girma+shop@gmail.com", null)).toBe("yosef_girma");
  });
  it("falls back to the full name, then a neutral default", () => {
    expect(usernameBase("1@x.com", "Yosef Girma")).toBe("yosef_girma");
    expect(usernameBase("", "")).toBe("player");
    expect(sanitizeUsernameBase("Zoë Åberg")).toBe("zoe_aberg");
  });
  it("keeps the base when free and appends two digits when taken", () => {
    expect(pickUsername("abyquest01", () => false, fixed(74))).toBe("abyquest01");
    const taken = new Set(["abyquest01"]);
    const name = pickUsername("abyquest01", (n) => taken.has(n), fixed(74));
    expect(name).toBe("abyquest01_74");
    expect(name).toMatch(valid);
  });
  it("stays within 24 characters and never produces hex strings", () => {
    const base = "a".repeat(24);
    const name = pickUsername(base, (n) => n === base, fixed(42));
    expect(name).toMatch(valid);
    expect(name.endsWith("_42")).toBe(true);
    const crowded = pickUsername(
      "sam",
      (n) => n === "sam" || /^sam_\d{2}$/.test(n),
      (lo, hi) => lo + Math.floor(Math.random() * (hi - lo)),
    );
    expect(crowded).toMatch(/^sam_\d{3,}$/);
    expect(crowded).not.toMatch(/player_[0-9a-f]{12}/);
  });
  it("prefers the Google name for the display name", () => {
    expect(displayNameFor("Aby Quest", "abyquest01@gmail.com")).toBe("Aby Quest");
    expect(displayNameFor("", "abyquest01@gmail.com")).toBe("abyquest01");
    expect(displayNameFor(undefined, "")).toBe("");
  });
  it("generates a unique username from an email with a numeric suffix", () => {
    const taken = new Set<string>();
    const random = (lo: number, hi: number) => lo + Math.floor(Math.random() * (hi - lo));
    const names = new Set<string>();
    for (let i = 0; i < 40; i++) {
      const name = generateUsernameForEmail("Aby.Quest+shop@gmail.com", (n) => taken.has(n), random);
      expect(name).toMatch(valid);
      expect(names.has(name)).toBe(false);
      names.add(name);
      taken.add(name);
    }
    expect([...names][0]).toBe("aby_quest");
    expect([...names].slice(1).every((n) => /^aby_quest_\d{2,}$/.test(n))).toBe(true);
  });
  it("falls back to the full name, then a default, for odd emails", () => {
    expect(generateUsernameForEmail("1@x.com", () => false, fixed(10), "Yosef Girma")).toBe("yosef_girma");
    expect(generateUsernameForEmail("", () => false, fixed(10))).toBe("player");
  });
  it("recognises the generated login domain", () => {
    expect(isGeneratedLoginEmail("abc@accounts.yeneloot.invalid")).toBe(true);
    expect(isGeneratedLoginEmail("ABC@Accounts.Yeneloot.Invalid")).toBe(true);
    expect(isGeneratedLoginEmail("abc@gmail.com")).toBe(false);
    expect(isGeneratedLoginEmail(null)).toBe(false);
  });
});

describe("safeNext", () => {
  it("allows only in-app destinations", () => {
    expect(safeNext("/account/orders/abc/payment")).toBe("/account/orders/abc/payment");
    expect(safeNext("/account?x=1")).toBe("/account?x=1");
    expect(safeNext("/order/abc")).toBe("/order/abc");
    expect(safeNext("/request/abc")).toBe("/request/abc");
    expect(safeNext("/fortnite/vbucks/package-1")).toBe("/fortnite/vbucks/package-1");
    expect(safeNext("/account/security?recovery=1")).toBe("/account/security?recovery=1");
  });
  it("falls back to /account for anything else", () => {
    for (const value of [undefined, null, "", "https://evil.example", "//evil.example", "/admin", "/accountant", "/account\\evil", "/account/x\r\nSet-Cookie: a=b", "javascript:alert(1)"])
      expect(safeNext(value as string | null | undefined)).toBe("/account");
  });
});
