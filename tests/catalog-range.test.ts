import { describe, expect, it } from "vitest";
import { createSeed } from "../src/lib/seed";
import { uniqueGames, wholeRows } from "../src/lib/discovery";
import { browseCatalogRange } from "../src/server/catalog";
import { CATALOG_PAGE_SIZE } from "../src/lib/catalog-paging";

const bigState = () => {
  const state = createSeed();
  const base = state.games.slice();
  for (let i = 0; i < 70; i++) {
    const g = base[i % base.length];
    state.games.push({
      ...g,
      id: `extra-${i}`,
      slug: `${g.slug}-${i}`,
      title: `${g.title} ${i}`,
      featuredOrder: 100 + i,
    });
  }
  return state;
};

describe("stitched catalog ranges", () => {
  it("returns the same games as the fixed 12-game pages, in order, with no gaps", async () => {
    const state = bigState();
    const everything = await browseCatalogRange(
      new URLSearchParams(),
      0,
      CATALOG_PAGE_SIZE,
      state,
    );
    expect(everything.items).toHaveLength(CATALOG_PAGE_SIZE);
    expect(everything.total).toBeGreaterThan(CATALOG_PAGE_SIZE);
    expect(new Set(everything.items.map((g) => g.id)).size).toBe(CATALOG_PAGE_SIZE);
    // The first paint (30) plus the follow-up request (30) equal one 60-game page.
    const first = await browseCatalogRange(new URLSearchParams(), 0, 30, state);
    const rest = await browseCatalogRange(new URLSearchParams(), 30, 30, state);
    expect([...first.items, ...rest.items].map((g) => g.id)).toEqual(
      everything.items.map((g) => g.id),
    );
    // An unaligned slice starts and ends where it should.
    const middle = await browseCatalogRange(new URLSearchParams(), 17, 20, state);
    expect(middle.items.map((g) => g.id)).toEqual(
      everything.items.slice(17, 37).map((g) => g.id),
    );
  });

  it("serves the second 60-game page and stops at the end of the catalog", async () => {
    const state = bigState();
    const second = await browseCatalogRange(
      new URLSearchParams(),
      CATALOG_PAGE_SIZE,
      CATALOG_PAGE_SIZE,
      state,
    );
    const { total } = await browseCatalogRange(new URLSearchParams(), 0, 1, state);
    expect(second.items).toHaveLength(Math.min(CATALOG_PAGE_SIZE, total - CATALOG_PAGE_SIZE));
    const beyond = await browseCatalogRange(new URLSearchParams(), 600, 30, state);
    expect(beyond.items).toHaveLength(0);
  });
});

describe("home shelf helpers", () => {
  const games = (n: number, prefix = "g") =>
    Array.from({ length: n }, (_, i) => ({ id: `${prefix}${i}`, title: `T${i}` }) as never);
  it("merges lists without repeating a listing", () => {
    const a = games(4);
    const merged = uniqueGames([a, [...games(6), ...a]]);
    expect(merged.map((g) => g.id)).toEqual(["g0", "g1", "g2", "g3", "g4", "g5"]);
    expect(uniqueGames([a], [a[0]]).map((g) => g.id)).toEqual(["g1", "g2", "g3"]);
  });
  it("keeps whole rows only", () => {
    expect(wholeRows(games(15), 12)).toHaveLength(12);
    expect(wholeRows(games(11), 12)).toHaveLength(6);
    expect(wholeRows(games(4), 12)).toHaveLength(4);
    expect(wholeRows(games(7), 12)).toHaveLength(6);
  });
});
