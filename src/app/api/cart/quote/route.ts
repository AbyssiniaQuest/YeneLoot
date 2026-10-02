import { catalogGame } from "@/server/catalog";
import { z } from "zod";
import { assertOrigin } from "@/server/auth";
import { readOperationalState, consumeRateLimit } from "@/server/repository";
import { cartLinesSchema } from "@/lib/cart-workflow";
import { resolveProduct } from "@/lib/orders";
import { productRequirements } from "@/lib/epic-workflow";
import { apiError, readJson } from "@/server/http";
export async function POST(request: Request) {
  try {
    assertOrigin(request);
    await consumeRateLimit("cart-quote", 180, 60000);
    const { lines } = z
        .object({ lines: cartLinesSchema })
        .strict()
        .parse(await readJson(request)),
      s = await readOperationalState();
    const games = await Promise.all(lines.filter(l=>l.type==="GAME").map(l=>catalogGame(l.productId,"id",s)));
    s.games=games.filter(g=>g!==null);
    return Response.json(
      {
        items: lines.map((line) => {
          try {
            const p = resolveProduct(s, line.type, line.productId);
            return {
              ...p,
              type: line.type,
              requirements: productRequirements(s, line.type, p.id, p.mode),
              available: true,
            };
          } catch {
            return { id: line.productId, type: line.type, available: false };
          }
        }),
      },
      { headers: { "Cache-Control": "no-store" } },
    );
  } catch (e) {
    return apiError(e);
  }
}
