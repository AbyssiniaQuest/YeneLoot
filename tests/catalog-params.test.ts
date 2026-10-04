import { describe, expect, it } from "vitest";
import { catalogParams } from "../src/server/catalog";
import { browseShop } from "../src/server/shop";
import { createSeed } from "../src/lib/seed";

const q = (s: string) => new URLSearchParams(s);

describe("catalog query whitelist", () => {
  it("drops unknown keys so they cannot make cache entries of their own", () => {
    const a = catalogParams(q("q=halo&utm_source=x&cachebust=1"));
    const b = catalogParams(q("q=halo&cachebust=2&foo=bar"));
    expect(a.toString()).toBe(b.toString());
    expect([...a.keys()].sort()).toEqual(["page", "q"]);
  });

  it("gives equal searches one key whatever order the parameters arrive in", () => {
    expect(catalogParams(q("sort=price-asc&genre=RPG&min=10")).toString()).toBe(
      catalogParams(q("min=10&genre=RPG&sort=price-asc")).toString(),
    );
  });

  it("keeps every filter the storefront uses", () => {
    const p = catalogParams(
      q(
        "q=zelda&genre=RPG&platform=provider-steam&publisher=Nintendo&featured=true&top=true&discount=true&sort=discount&min=1000&max=5000.5&page=3",
      ),
    );
    expect(Object.fromEntries(p)).toEqual({
      page: "3",
      q: "zelda",
      genre: "RPG",
      platform: "provider-steam",
      publisher: "Nintendo",
      featured: "true",
      top: "true",
      discount: "true",
      sort: "discount",
      min: "1000",
      max: "5000.5",
    });
  });

  it("ignores non-numeric and out-of-range prices instead of passing them on (min=0x10 was a 500)", () => {
    for (const bad of ["0x10", "1e3", "-1", "NaN", "Infinity", "1,5", "12345678901", " ", "abc", "0b1"]) {
      const p = catalogParams(q(`min=${encodeURIComponent(bad)}&max=${encodeURIComponent(bad)}`));
      expect(p.has("min"), bad).toBe(false);
      expect(p.has("max"), bad).toBe(false);
    }
    expect(catalogParams(q("min=5%20")).get("min")).toBe("5");
    expect(catalogParams(q("min=007&max=10.50")).get("min")).toBe("7");
    expect(catalogParams(q("min=007&max=10.50")).get("max")).toBe("10.5");
  });

  it("clamps page, sort, flags and text", () => {
    expect(catalogParams(q("page=0x10")).get("page")).toBe("1");
    expect(catalogParams(q("page=-4")).get("page")).toBe("1");
    expect(catalogParams(q("page=999999")).get("page")).toBe("100000");
    expect(catalogParams(q("page=2.5")).get("page")).toBe("1");
    expect(catalogParams(q("sort=DROP")).has("sort")).toBe(false);
    expect(catalogParams(q("featured=1&top=yes&discount=TRUE")).toString()).toBe(
      "page=1&q=",
    );
    expect(catalogParams(q("q=" + "a".repeat(500))).get("q")).toHaveLength(100);
    expect(catalogParams(q("genre=" + "g".repeat(500))).get("genre")).toHaveLength(100);
    expect(catalogParams(q("genre=")).has("genre")).toBe(false);
  });

  it("is stable when applied twice (the range code normalises again)", () => {
    const once = catalogParams(q("q=a&sort=newest&min=5&junk=1"));
    expect(catalogParams(once).toString()).toBe(once.toString());
  });
});

describe("shop query whitelist", () => {
  const state = createSeed();
  it("ignores unknown keys and bad numbers without failing", async () => {
    const base = await browseShop(q(""), state);
    const noisy = await browseShop(q("page=0x10&cachebust=1&category="), state);
    expect(noisy.items.map((i) => i.id)).toEqual(base.items.map((i) => i.id));
    const huge = await browseShop(q("page=99999999999&q=" + "x".repeat(400)), state);
    expect(huge.items).toEqual([]);
  });
});
