import { describe, expect, it } from "vitest";
import { mapEgdataOffer, type EgdataOffer } from "../src/server/egdata";

describe("lightweight Epic catalog records", () => {
  it("stores discovery data without full media or long detail content", () => {
    const offer: EgdataOffer = {
      id: "epic-offer-123",
      namespace: "epic-namespace",
      title: "Example Game",
      description: "A game for the catalog.",
      longDescription: "Detailed provider text ".repeat(400),
      keyImages: [
        { type: "OfferImageTall", url: "https://example.com/cover.jpg" },
        { type: "Thumbnail", url: "https://example.com/small.jpg" },
        { type: "featuredMedia", url: "https://example.com/screenshot.jpg" },
      ],
      tags: [{ name: "Action" }],
      price: {
        price: { currencyCode: "USD", originalPrice: 2999, discountPrice: 1999 },
      },
    };
    const lightweight = mapEgdataOffer(offer, true);
    const detailed = mapEgdataOffer(offer);
    expect(lightweight).not.toBeNull();
    expect(lightweight?.cardImage).toBe("https://example.com/small.jpg");
    expect(lightweight?.sourceCurrency).toBe("USD");
    expect(lightweight?.description.length).toBeLessThanOrEqual(300);
    expect(lightweight?.screenshots).toEqual([]);
    expect(detailed?.screenshots).toContain("https://example.com/screenshot.jpg");
    expect(detailed?.description.length).toBeGreaterThan(1000);
  });
});
