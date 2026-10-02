import { describe, expect, it } from "vitest";
import {
  displayNameFor,
  pickUsername,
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
});
