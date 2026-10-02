import { describe, expect, it } from "vitest";
import { createSeed } from "../src/lib/seed";
import { selectDiscoverySections } from "../src/lib/discovery";

describe("Discovery ranking in local preview", () => {
  it("retains separate provider offers and skips disabled or unavailable listings", () => {
    const state = createSeed();
    const epic = state.games.find((game) => game.slug === "grand-theft-auto-v")!;
    const steam = {
      ...epic,
      id: "local-steam-gta",
      platformId: "provider-steam",
      slug: "grand-theft-auto-v-steam",
      manualEtbPrice: 4300,
    };
    state.games.push(steam);
    state.platforms.push({ ...state.platforms[0], id: "provider-steam", code: "STEAM", name: "Steam", isEnabled: true });
    const both = selectDiscoverySections(state);
    expect(both.hero.map((game) => game.id)).toContain(epic.id);
    expect(both.hero.map((game) => game.id)).toContain(steam.id);
    state.platforms.find((provider) => provider.id === "epic")!.isEnabled = false;
    const steamOnly = selectDiscoverySections(state);
    expect(steamOnly.hero.map((game) => game.id)).toContain(steam.id);
    expect([...steamOnly.hero, ...steamOnly.deals, ...steamOnly.favorites].every((game) => game.platformId !== "epic")).toBe(true);
    state.platforms.find((provider) => provider.id === "epic")!.isEnabled = true;
    state.platforms.find((provider) => provider.id === "provider-steam")!.isEnabled = false;
    epic.isVisible = false;
    const fallback = selectDiscoverySections(state);
    expect(fallback.hero).toHaveLength(4);
    expect(fallback.hero.some((game) => game.id === epic.id)).toBe(false);
  });
});
