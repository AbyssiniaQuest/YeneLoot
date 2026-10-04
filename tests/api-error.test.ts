import { describe, expect, it, vi } from "vitest";
import { z } from "zod";
import { FieldError, RateLimitedError } from "@/lib/app-errors";
import {
  GENERIC_ERROR,
  apiError,
  describeError,
  isInternalError,
} from "../src/server/http";

describe("describeError", () => {
  it("does not prefix a Zod message that has no path", () => {
    const schema = z.string().min(6, "Use at least 6 characters");
    const result = schema.safeParse("abc");
    expect(result.success).toBe(false);
    if (result.success) return;
    const described = describeError(result.error);
    expect(described.message).toBe("Use at least 6 characters");
    expect(described.message.startsWith(":")).toBe(false);
    expect(described.status).toBe(400);
  });
  it("keeps the field name when there is one and exposes it", () => {
    const result = z
      .object({ password: z.string().min(6, "Use at least 6 characters") })
      .safeParse({ password: "abc" });
    if (result.success) throw new Error("expected failure");
    const described = describeError(result.error);
    expect(described.message).toBe("password: Use at least 6 characters");
    expect(described.field).toBe("password");
  });
  it("replaces Zod's developer wording", () => {
    const missing = z.object({ a: z.string() }).strict().safeParse({ b: 1 });
    if (missing.success) throw new Error("expected failure");
    const text = describeError(missing.error).message;
    expect(text).not.toMatch(/expected|Unrecognized|Invalid input|received/i);
    const bare = z.number().safeParse("x");
    if (bare.success) throw new Error("expected failure");
    expect(describeError(bare.error).message).toBe("Please check the details and try again.");
  });
  it("passes through plain Error messages thrown by app code", () => {
    for (const message of [
      "Store is busy. Please retry.",
      "That username is unavailable",
      "DUPLICATE_REFERENCE: This transaction reference has already been used.",
      "Database update failed",
    ]) {
      const described = describeError(new Error(message));
      expect(described.message).toBe(message);
      expect(described.internal).toBe(false);
      expect(described.status).toBe(400);
    }
  });
  it("keeps the status mapping for auth and limits", () => {
    expect(describeError(new Error("Unauthorized")).status).toBe(401);
    expect(describeError(new Error("Forbidden: staff only")).status).toBe(403);
    expect(describeError(new Error("Too many requests. Please try again later.")).status).toBe(429);
  });
  it("returns the wait for rate limited errors", () => {
    const described = describeError(new RateLimitedError(7 * 60));
    expect(described.status).toBe(429);
    expect(described.retryAfter).toBe(420);
    expect(described.message).toBe("Too many attempts. Try again in 7 minutes.");
  });
  it("carries a field from FieldError", () => {
    const described = describeError(new FieldError("email", "Enter a valid email address"));
    expect(described).toMatchObject({ field: "email", message: "Enter a valid email address", status: 400 });
  });
  it("hides internal errors behind a generic message", () => {
    const internal: unknown[] = [
      { code: "23505", details: "Key (email)=(a@b.c) already exists.", hint: null, message: "duplicate key value violates unique constraint" },
      Object.assign(new Error("connect ECONNREFUSED 10.0.0.1:5432"), { code: "ECONNREFUSED", errno: -111, syscall: "connect" }),
      Object.assign(new Error("The first argument must be of type string"), { code: "ERR_INVALID_ARG_TYPE" }),
      new TypeError("Cannot read properties of undefined (reading 'id')"),
      new RangeError("Invalid array length"),
      new SyntaxError("Unexpected token < in JSON at position 0"),
      new ReferenceError("foo is not defined"),
      new Error("Input buffer contains unsupported image format"),
      new Error("fetch failed"),
      new Error('relation "orders" does not exist'),
      "a thrown string",
    ];
    for (const error of internal) {
      expect(isInternalError(error), String(error)).toBe(true);
      const described = describeError(error);
      expect(described.message).toBe(GENERIC_ERROR);
      expect(described.status).toBe(500);
      expect(described.internal).toBe(true);
    }
    expect(GENERIC_ERROR).toBe("Something went wrong. Please try again.");
  });
  it("does not treat our own errors as internal", () => {
    expect(isInternalError(new Error("Store is busy. Please retry."))).toBe(false);
    expect(isInternalError(new FieldError("a", "b"))).toBe(false);
    expect(isInternalError(new RateLimitedError(30))).toBe(false);
  });
});

describe("apiError", () => {
  it("builds a no-store JSON response with Retry-After for limits", async () => {
    const response = apiError(new RateLimitedError(90));
    expect(response.status).toBe(429);
    expect(response.headers.get("Retry-After")).toBe("90");
    expect(response.headers.get("Cache-Control")).toBe("no-store");
    expect(await response.json()).toEqual({
      error: "Too many attempts. Try again in 2 minutes.",
    });
  });
  it("logs internal errors without secrets and returns the generic text", async () => {
    const spy = vi.spyOn(console, "error").mockImplementation(() => {});
    const response = apiError(
      new TypeError("boom Bearer abc.def.ghi eyJhbGciOiJIUzI1NiJ9.eyJzdWIiOiIxMjM0NTY3ODkwIn0.c2lnbmF0dXJlMTIz"),
    );
    expect(response.status).toBe(500);
    expect(await response.json()).toEqual({ error: GENERIC_ERROR });
    expect(spy).toHaveBeenCalledOnce();
    const logged = JSON.stringify(spy.mock.calls[0]);
    expect(logged).not.toContain("eyJhbGci");
    expect(logged).not.toContain("abc.def.ghi");
    spy.mockRestore();
  });
  it("includes the field only when there is one", async () => {
    expect(await apiError(new FieldError("password", "Choose a less common password")).json()).toEqual({
      error: "Choose a less common password",
      field: "password",
    });
    expect(await apiError(new Error("Nope")).json()).toEqual({ error: "Nope" });
  });
});
