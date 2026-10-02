import nextEnv from "@next/env";
nextEnv.loadEnvConfig(process.cwd());
const { readState, mutateState } = await import("../src/server/repository");
const { EgdataGameCatalogProvider } = await import("../src/server/egdata");
const { enrichGame } = await import("../src/server/game-content");
const provider = new EgdataGameCatalogProvider();
const state = await readState();
for (const g of state.games.filter(
  (g) => g.id.startsWith("game-") && g.originalUsdPrice > 0,
)) {
  try {
    const source = /^[0-9a-f]{32}$/.test(g.externalId)
      ? await provider.getGame(g.externalId)
      : (await provider.searchGames(g.title)).find(
          (x) => x.title.toLowerCase() === g.title.toLowerCase(),
        );
    if (source)
      await mutateState((s) => {
        const game = s.games.find((x) => x.id === g.id)!;
        if (!game.contentLocked)
          Object.assign(game, {
            description: source.description,
            shortDescription: source.shortDescription,
            coverImage: source.coverImage,
            externalId: source.externalId,
            developer: source.developer,
            publisher: source.publisher,
            genres: source.genres,
            tags: source.tags,
            releaseDate: source.releaseDate,
            sourceUrl: source.sourceUrl,
            heroImage: game.id === "game-1" ? game.heroImage : source.heroImage,
          });
      });
    const fresh = (await readState()).games.find((x) => x.id === g.id)!;
    await enrichGame(fresh);
    console.log(`${fresh.title}: content refreshed`);
  } catch (error) {
    console.log(
      `${g.title}: retained existing content (${error instanceof Error ? error.message : "provider error"})`,
    );
  }
}
