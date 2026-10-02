import { it, expect } from "vitest";
import { readJson, readUploadForm } from "../src/server/http";
it("limits streamed JSON bodies even without Content-Length", async () => {
  await expect(
    readJson(
      new Request("http://test", { method: "POST", body: "x".repeat(250001) }),
    ),
  ).rejects.toThrow("Request too large");
  await expect(
    readJson(new Request("http://test", { method: "POST", body: "not json" })),
  ).rejects.toThrow("Invalid JSON request");
  expect(
    await readJson(
      new Request("http://test", { method: "POST", body: '{"ok":true}' }),
    ),
  ).toEqual({ ok: true });
});
it("rejects oversized multipart bodies before parsing them", async () => {
  await expect(
    readUploadForm(
      new Request("http://test", {
        method: "POST",
        body: "x".repeat(6 * 1024 * 1024 + 1),
      }),
    ),
  ).rejects.toThrow("Upload exceeds 6 MB");
});
