import { catalogGame } from "@/server/catalog";
import { z } from "zod";
import { assertOrigin } from "@/server/auth";
import { readOperationalState } from "@/server/repository";
import { cartLinesSchema } from "@/lib/cart-workflow";
import { publicQuoteItem } from "@/server/cart-quote";
import { apiError, readJson } from "@/server/http";
import { limitRequest, rateLimitResponse } from "@/server/route-limits";
export async function POST(request: Request) {
  try {
    assertOrigin(request);
    // Counted in this server's memory: a quote is cheap and runs on every cart
    // view, so it must not cost a database write. Per address, plus a site-wide
    // circuit breaker far above normal traffic.
    await limitRequest(request, {
      key: "cart-quote",
      store: "memory",
      perIp: [240, 60],
      global: [1200, 60],
    });
    // cartLinesSchema allows at most MAX_CART_LINES (8) lines (the cart's own limit).
    const { lines } = z
        .object({ lines: cartLinesSchema })
        .strict()
        .parse(await readJson(request)),
      cached = await readOperationalState();
    const games = await Promise.all(lines.filter(l=>l.type==="GAME").map(l=>catalogGame(l.productId,"id",cached)));
    // A copy: the cached state is shared by every request on this server.
    const s = { ...cached, games: games.filter((g) => g !== null) };
    return Response.json(
      { items: lines.map((line) => publicQuoteItem(s, line)) },
      { headers: { "Cache-Control": "no-store" } },
    );
  } catch (e) {
    return rateLimitResponse(e) ?? apiError(e);
  }
}
