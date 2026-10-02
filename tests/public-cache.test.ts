import { afterEach, expect, it, vi } from "vitest";
import { invalidatePublicReads, publicRead } from "../src/server/public-cache";
afterEach(() => {
  vi.useRealTimers();
  invalidatePublicReads();
  vi.restoreAllMocks();
});
it("coalesces public reads and expires cached results", async () => {
  vi.useFakeTimers();
  let calls = 0;
  const load = async () => ++calls;
  expect(
    await Promise.all([publicRead("test", load), publicRead("test", load)]),
  ).toEqual([1, 1]);
  await vi.advanceTimersByTimeAsync(16000);
  expect(await publicRead("test", load)).toBe(2);
});
it("retries once and serves bounded last-known-good public data", async () => {
  vi.useFakeTimers();
  vi.spyOn(console, "error").mockImplementation(() => {});
  await publicRead("test", async () => 42, 1000);
  await vi.advanceTimersByTimeAsync(2000);
  const fail = vi.fn(async () => {
    throw new Error("temporary database failure");
  });
  const result = publicRead("test", fail, 1000);
  await vi.advanceTimersByTimeAsync(201);
  expect(await result).toBe(42);
  expect(fail).toHaveBeenCalledTimes(2);
  invalidatePublicReads();
  const unavailable = expect(publicRead("test", fail)).rejects.toThrow(
    "temporary database failure",
  );
  await vi.advanceTimersByTimeAsync(201);
  await unavailable;
});
