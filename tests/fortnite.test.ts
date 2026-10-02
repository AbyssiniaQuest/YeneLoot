import { describe, it, expect } from "vitest";
import { parseFortniteShop } from "../src/server/fortnite-feed";
describe("Fortnite live feed mapping", () => {
  it("includes skins, tracks, vehicles and actual bundle artwork with exact prices", () => {
    const raw = {
      data: {
        date: "2026-09-19T00:00:00Z",
        entries: [
          {
            offerId: "skin",
            finalPrice: 1200,
            giftable: true,
            brItems: [
              {
                id: "a",
                name: "Outfit",
                images: { featured: "https://example.test/skin.png" },
                type: { value: "outfit" },
              },
            ],
          },
          {
            offerId: "song",
            finalPrice: 500,
            giftable: true,
            tracks: [
              {
                id: "t",
                title: "A Song",
                artist: "Artist",
                albumArt: "https://example.test/album.png",
              },
            ],
          },
          {
            offerId: "car",
            finalPrice: 400,
            giftable: true,
            cars: [
              {
                id: "c",
                name: "Wheels",
                images: { large: "https://example.test/wheels.png" },
              },
            ],
          },
          {
            offerId: "bundle",
            finalPrice: 2500,
            giftable: true,
            bundle: {
              name: "The Bundle",
              image: "https://example.test/bundle.png",
            },
            brItems: [
              { id: "a", name: "Outfit" },
              { id: "b", name: "Pickaxe" },
            ],
          },
        ],
      },
    };
    const { items } = parseFortniteShop(raw);
    expect(items).toHaveLength(4);
    expect(items.map((i) => i.vbucksAmount)).toEqual([1200, 500, 400, 2500]);
    expect(items.map((i) => i.category)).toEqual([
      "Outfits",
      "Jam Tracks",
      "Vehicles",
      "Bundles",
    ]);
    expect(items[3].image).toBe("https://example.test/bundle.png");
    expect(items[3].bundleDetails).toBe("Outfit, Pickaxe");
  });
  it("does not assume unknown gift eligibility", () => {
    const { items } = parseFortniteShop({
      data: {
        date: "2026-09-19",
        entries: [
          {
            offerId: "x",
            finalPrice: 500,
            brItems: [{ id: "x", name: "Unknown" }],
          },
        ],
      },
    });
    expect(items[0].isGiftable).toBe(false);
  });
});
