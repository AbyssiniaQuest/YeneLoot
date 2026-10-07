import { describe, expect, it } from "vitest";
import { alertGameIds, inBatches } from "../src/lib/price-alerts";

const change = (gameId: string, reviewStatus: string) => ({ gameId, reviewStatus }) as never;

describe("pricing page alerts", () => {
  it("asks only for games with an alert still to review", () => {
    const changes = [
      ...Array.from({ length: 501 }, (_, i) => change(`auto-${i}`, "AUTO_APPLIED")),
      change("g1", "UNREVIEWED"),
      change("g1", "UNREVIEWED"),
      change("g2", "UNREVIEWED"),
      change("g3", "DISMISSED"),
    ];
    expect(alertGameIds(changes)).toEqual(["g1", "g2"]);
  });
  it("splits a long id list so a request never carries more than 50 ids", () => {
    const ids = Array.from({ length: 120 }, (_, i) => `id-${i}`);
    const batches = inBatches(ids);
    expect(batches.map((b) => b.length)).toEqual([50, 50, 20]);
    expect(batches.flat()).toEqual(ids);
    expect(inBatches([])).toEqual([]);
  });
});
