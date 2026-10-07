import { assertOrigin, requireAdmin } from "@/server/auth";
import { readStorefrontState } from "@/server/catalog";
import { readState, serviceClient, supabaseConfigured } from "@/server/repository";
import { apiError, readJson } from "@/server/http";
import { epicCardSchema } from "@/lib/validation";
import {
  buildEpicCardRule,
  epicCardRule,
  epicPlatform,
  previewEpicPricing,
  type PreviewGame,
} from "@/lib/epic-pricing";

const PAGE = 1000;
const MAX_PAGES = 60;
// Only what the price needs: full game rows carry long descriptions, and
// reading thousands of them at once is what made this page fail before.
const COLUMNS = [
  "id",
  "platformId:data->>platformId",
  "genres:data->genres",
  "publisher:data->>publisher",
  "originalUsdPrice:data->originalUsdPrice",
  "saleUsdPrice:data->saleUsdPrice",
  "discountStartsAt:data->>discountStartsAt",
  "discountEndsAt:data->>discountEndsAt",
  "manualEtbPrice:data->manualEtbPrice",
  "isVisible:data->isVisible",
  "isSupported:data->isSupported",
  "isBlocked:data->isBlocked",
  "isApproved:data->isApproved",
].join(",");

/** Read-only: shows what saving the Epic games pricing card would do. Stores nothing. */
export async function POST(request: Request) {
  try {
    assertOrigin(request);
    const admin = await requireAdmin("pricing");
    const input = epicCardSchema.parse(await readJson(request));
    const s = await readStorefrontState(),
      platform = epicPlatform(s.platforms);
    if (!platform) throw new Error("The Epic platform is not set up");
    let games: PreviewGame[] = [];
    if (supabaseConfigured()) {
      for (let page = 0; page < MAX_PAGES; page++) {
        const result = await serviceClient()
          .from("games")
          .select(COLUMNS)
          .eq("data->>platformId", platform.id)
          .order("id")
          .range(page * PAGE, page * PAGE + PAGE - 1);
        if (result.error) throw new Error("Game prices temporarily unavailable");
        const rows = (result.data ?? []) as unknown as PreviewGame[];
        games.push(...rows);
        if (rows.length < PAGE) break;
      }
    } else
      games = (await readState()).games.filter((g) => g.platformId === platform.id);
    const candidate = buildEpicCardRule(
      epicCardRule(s.pricingRules),
      input,
      platform.id,
      admin.id,
    );
    return Response.json(
      previewEpicPricing({
        games,
        rules: s.pricingRules,
        settings: s.settings,
        candidate,
      }),
    );
  } catch (error) {
    return apiError(error);
  }
}
