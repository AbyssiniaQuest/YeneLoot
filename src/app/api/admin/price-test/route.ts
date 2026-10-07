import { z } from "zod";
import { assertOrigin, requireAdmin } from "@/server/auth";
import { readStorefrontState } from "@/server/catalog";
import { serviceClient, supabaseConfigured } from "@/server/repository";
import { createSeed } from "@/lib/seed";
import type { Game } from "@/lib/types";
import { calculateGameEtbPrice } from "@/lib/pricing";
import { epicPlatform } from "@/lib/epic-pricing";
import { apiError, readJson } from "@/server/http";
export async function POST(request: Request) {
  try {
    assertOrigin(request);
    await requireAdmin("pricing");
    const input = z
      .object({
        usd: z.number().nonnegative(),
        sale: z.number().nonnegative().nullable(),
        gameId: z.string().optional(),
      })
      .strict()
      .parse(await readJson(request));
    if (input.sale !== null && input.sale > input.usd)
      throw new Error("Sale exceeds original price");
    const s = await readStorefrontState();
    let selected: Game | undefined;
    if (input.gameId && supabaseConfigured()) {
      const row = await serviceClient().from("games").select("data").eq("id", input.gameId).maybeSingle();
      if (row.error) throw new Error("Game data temporarily unavailable");
      selected = row.data?.data as Game | undefined;
    } else if (input.gameId) selected = s.games.find((g) => g.id === input.gameId);
    if (input.gameId && !selected) throw new Error("Game not found");
    const game = structuredClone(selected ?? createSeed().games[0]);
    if (!input.gameId) {
      game.id = "tester";
      // The tester answers "what would a game of this price cost on Epic".
      game.platformId = epicPlatform(s.platforms)?.id ?? "";
      game.genres = [];
      game.publisher = "";
      game.manualEtbPrice = null;
    }
    Object.assign(game, {
      originalUsdPrice: input.usd,
      saleUsdPrice: input.sale,
      discountStartsAt: null,
      discountEndsAt: null,
    });
    return Response.json(
      calculateGameEtbPrice(game, s.pricingRules, s.settings),
    );
  } catch (error) {
    return apiError(error);
  }
}
