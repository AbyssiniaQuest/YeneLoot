import { afterEach, describe, expect, it, vi } from "vitest";
import {
  OFFLINE_MESSAGE,
  PortalError,
  SERVER_MESSAGE,
  TIMEOUT_MESSAGE,
  fetchJson,
  messageForBadResponse,
  portalPost,
} from "@/lib/client-fetch";

afterEach(() => vi.unstubAllGlobals());

describe("friendly network errors", () => {
  it("turns an offline failure into a plain message", async () => {
    vi.stubGlobal("fetch", () => Promise.reject(new TypeError("Failed to fetch")));
    await expect(portalPost("/x", {})).rejects.toMatchObject({
      message: "No connection. Check your internet and try again.",
      code: "offline",
    });
    expect(OFFLINE_MESSAGE).toBe("No connection. Check your internet and try again.");
  });
  it("turns an HTML error page into a friendly message, never 'Unexpected token'", async () => {
    vi.stubGlobal(
      "fetch",
      async () => new Response("<!DOCTYPE html><h1>502</h1>", { status: 502 }),
    );
    const error = await portalPost("/x", {}).catch((e) => e);
    expect(error).toBeInstanceOf(PortalError);
    expect(error.message).toBe(SERVER_MESSAGE);
    expect(error.message).not.toMatch(/Unexpected|token|JSON/i);
  });
  it("reports a timeout", async () => {
    vi.stubGlobal(
      "fetch",
      (_url: string, init: RequestInit) =>
        new Promise((_resolve, reject) =>
          init.signal?.addEventListener("abort", () =>
            reject(new DOMException("aborted", "AbortError")),
          ),
        ),
    );
    await expect(fetchJson("/x", {}, { timeoutMs: 20 })).rejects.toMatchObject({
      message: TIMEOUT_MESSAGE,
      code: "timeout",
    });
  });
  it("keeps the server's own message, code and field", async () => {
    vi.stubGlobal(
      "fetch",
      async () =>
        Response.json(
          { error: "Choose a less common password", field: "password", code: "weak" },
          { status: 400 },
        ),
    );
    await expect(portalPost("/x", {})).rejects.toMatchObject({
      message: "Choose a less common password",
      field: "password",
      code: "weak",
      status: 400,
    });
  });
  it("returns parsed JSON on success and for fetchJson errors", async () => {
    vi.stubGlobal("fetch", async () => Response.json({ ok: true, next: "/account" }));
    await expect(portalPost("/x", {})).resolves.toEqual({ ok: true, next: "/account" });
    vi.stubGlobal("fetch", async () => Response.json({ error: "Nope" }, { status: 400 }));
    const { response, data } = await fetchJson<{ error: string }>("/x");
    expect(response.ok).toBe(false);
    expect(data.error).toBe("Nope");
  });
  it("words rate limits with the wait", () => {
    expect(messageForBadResponse(429, 420)).toBe("Too many attempts. Try again in 7 minutes.");
    expect(messageForBadResponse(429)).toMatch(/few minutes/);
    expect(messageForBadResponse(500)).toBe(SERVER_MESSAGE);
  });
});
