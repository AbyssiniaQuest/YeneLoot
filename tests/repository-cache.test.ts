import { beforeEach, describe, expect, it, vi } from "vitest";
import { publicRead, invalidatePublicReads } from "../src/server/public-cache";
import { invalidateHostedState, touchesPublicData } from "../src/server/repository";

describe("which mutations flush the public caches", () => {
  it("treats portal, chat, payment, order and notification collections as private", () => {
    expect(
      touchesPublicData([
        "orders",
        "orderHistory",
        "conversations",
        "chatMessages",
        "chatReads",
        "notifications",
        "paymentVerifications",
        "paymentJobs",
        "customerProfiles",
        "auditLogs",
      ]),
    ).toBe(false);
  });

  it("flushes for anything that can change the catalog, prices, settings, shop or content", () => {
    for (const key of ["games", "settings", "pricingRules", "shopItems", "exclusions", "platforms", "content", "proofs", "packages", "shopHealth", "contactMethods", "requirementConfigs", "somethingNew"])
      expect(touchesPublicData([key]), key).toBe(true);
    // one public collection among private ones is enough
    expect(touchesPublicData(["orders", "games"])).toBe(true);
  });

  describe("invalidateHostedState", () => {
    beforeEach(() => invalidatePublicReads());
    const load = () => vi.fn(async () => "value");

    it("keeps the public catalog/shop cache when told the change cannot reach it", async () => {
      const loader = load();
      await publicRead("catalog:test", loader);
      invalidateHostedState({ publicReads: false });
      await publicRead("catalog:test", loader);
      expect(loader).toHaveBeenCalledTimes(1);
    });

    it("flushes the public cache by default (the safe behaviour)", async () => {
      const loader = load();
      await publicRead("catalog:test", loader);
      invalidateHostedState();
      await publicRead("catalog:test", loader);
      expect(loader).toHaveBeenCalledTimes(2);
    });

    it("an explicit publicReads: true flushes too", async () => {
      const loader = load();
      await publicRead("shop:test", loader);
      invalidateHostedState({ publicReads: true });
      await publicRead("shop:test", loader);
      expect(loader).toHaveBeenCalledTimes(2);
    });
  });
});
