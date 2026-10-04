import { describe, expect, it } from "vitest";
import {
  COMMON_PASSWORDS,
  MAX_PASSWORD_LENGTH,
  MIN_PASSWORD_LENGTH,
  PASSWORD_TOO_COMMON,
  PASSWORD_TOO_SHORT,
  passwordProblem,
} from "@/lib/customer-password";

describe("customer password rule", () => {
  it("requires 6 to 128 characters", () => {
    expect(MIN_PASSWORD_LENGTH).toBe(6);
    expect(MAX_PASSWORD_LENGTH).toBe(128);
    expect(passwordProblem("a1b2c")).toBe(PASSWORD_TOO_SHORT);
    expect(passwordProblem("")).toBe(PASSWORD_TOO_SHORT);
    expect(passwordProblem("k9#mQ2")).toBeNull();
    expect(passwordProblem("x7".repeat(64))).toBeNull();
    expect(passwordProblem("x7".repeat(64) + "!")).toMatch(/at most 128/);
  });
  it("accepts a 6 character password that is not common", () => {
    expect(passwordProblem("tr0ub4")).toBeNull();
  });
  it("rejects the most common passwords, in any case", () => {
    for (const bad of [
      "123456",
      "1234567",
      "12345678",
      "password",
      "PASSWORD",
      "Qwerty",
      "111111",
      "000000",
      "abc123",
      "yeneloot",
      "YeneLoot",
    ])
      expect(passwordProblem(bad), bad).toBe(PASSWORD_TOO_COMMON);
    expect(PASSWORD_TOO_COMMON).toBe("Choose a less common password");
    for (const entry of COMMON_PASSWORDS)
      expect(entry).toBe(entry.toLowerCase());
  });
  it("rejects repeated characters and plain runs", () => {
    for (const bad of ["aaaaaa", "999999", "abcdef", "987654", "wxyz"])
      if (bad.length >= 6) expect(passwordProblem(bad), bad).toBe(PASSWORD_TOO_COMMON);
  });
  it("rejects the username or email as the password", () => {
    const context = { username: "samuel_k", email: "sam.k92@example.com" };
    expect(passwordProblem("samuel_k", context)).toBe(PASSWORD_TOO_COMMON);
    expect(passwordProblem("SAMUEL_K", context)).toBe(PASSWORD_TOO_COMMON);
    expect(passwordProblem("sam.k92@example.com", context)).toBe(PASSWORD_TOO_COMMON);
    expect(passwordProblem("sam.k92", context)).toBe(PASSWORD_TOO_COMMON);
    expect(passwordProblem("samuel_k!7", context)).toBeNull();
  });
});
