import type { Game, State } from "./types";
import { isPublicGame } from "./business";
import { calculateGameEtbPrice, getActiveSourcePrice } from "./pricing";

// A stable global-popularity seed for paid games. This is editorial data, not a
// request to a provider on each visit. New titles can be added without moving
// or merging provider-specific catalog records.
export const DISCOVERY_RANKED_TITLES = [
  "Grand Theft Auto V",
  "Baldur's Gate 3",
  "Cyberpunk 2077",
  "Red Dead Redemption 2",
  "EA Sports FC 26",
  "Hogwarts Legacy",
  "Elden Ring",
  "Kingdom Come Deliverance II",
  "Assassin's Creed Mirage",
  "Borderlands 4",
  "Clair Obscur Expedition 33",
  "Split Fiction",
  "Alan Wake 2",
  "Dead by Daylight",
  "Hades II",
  "ARC Raiders",
  "Marvel's Spider-Man",
  "God of War",
  "The Last of Us",
  "Star Wars Jedi Survivor",
  "Resident Evil 4",
  "Far Cry 6",
  "Watch Dogs 2",
  "Assassin's Creed Origins",
  "Tom Clancy's The Division 2",
  "Final Fantasy VII Remake",
  "Riders Republic",
  "Immortals Fenyx Rising",
  "The Witcher 3",
  "Black Myth Wukong",
  "Helldivers 2",
  "Dying Light 2",
  "Mortal Kombat 1",
  "NBA 2K26",
  "Forza Horizon 5",
  "Sid Meier's Civilization VII",
  "Assassin's Creed Valhalla",
  "Assassin's Creed Shadows",
  "Assassin's Creed Odyssey",
  "Assassin's Creed Unity",
  "For Honor",
  "Far Cry 5",
  "Watch Dogs Legion",
  "Prince of Persia",
  "The Crew Motorfest",
  "It Takes Two",
  "Hollow Knight Silksong",
  "Hades",
  "Control Ultimate Edition",
  "Hitman World of Assassination",
  "Tomb Raider",
  "Metro Exodus",
  "Disco Elysium",
  "Sifu",
  "Subnautica",
  "Cuphead",
  "Celeste",
  "SnowRunner",
  "Cities Skylines",
] as const;

export type DiscoverySections = {
  hero: Game[];
  deals: Game[];
  favorites: Game[];
};

const titleKey = (title: string) =>
  title.toLowerCase().replace(/[^a-z0-9]+/g, " ").trim();

// The SQLite demo uses the same selection rules as the indexed Supabase RPC.
export function selectDiscoverySections(state: State): DiscoverySections {
  const enabled = new Set(state.platforms.filter((p) => p.isEnabled).map((p) => p.id));
  const eligible = state.games.filter((game) =>
    enabled.has(game.platformId) &&
    isPublicGame(game, state.settings) &&
    calculateGameEtbPrice(game, state.pricingRules, state.settings).final > 0,
  );
  const ranked: Game[] = [];
  const used = new Set<string>();
  for (const title of DISCOVERY_RANKED_TITLES) {
    const key = titleKey(title);
    const perProvider = new Map<string, Game>();
    for (const game of eligible) {
      if (!(" " + titleKey(game.title) + " ").includes(" " + key + " ") || used.has(game.id)) continue;
      const previous = perProvider.get(game.platformId);
      if (!previous ||
        Number(titleKey(game.title) === key) > Number(titleKey(previous.title) === key) ||
        (game.isTopSeller && !previous.isTopSeller))
        perProvider.set(game.platformId, game);
    }
    for (const game of perProvider.values()) {
      ranked.push(game);
      used.add(game.id);
    }
  }
  const hero = ranked.slice(0, 4);
  const heroIds = new Set(hero.map((g) => g.id));
  const deals = ranked
    .filter((g) => getActiveSourcePrice(g) < g.originalUsdPrice)
    .sort((a, b) => Number(heroIds.has(a.id)) - Number(heroIds.has(b.id)))
    .slice(0, 6);
  const usedFirst = new Set([...hero, ...deals].map((g) => g.id));
  const favorites = [...ranked]
    .sort((a, b) => Number(usedFirst.has(a.id)) - Number(usedFirst.has(b.id)))
    .slice(0, 6);
  return { hero, deals, favorites };
}
