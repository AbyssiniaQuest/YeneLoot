import { z } from "zod";
import { assertOrigin, requireAdmin } from "@/server/auth";
import { syncCatalog, refreshShop } from "@/server/providers";
import { apiError, readJson } from "@/server/http";
import { queueCatalogSync, processCatalogBatch } from "@/server/catalog-jobs";
export async function POST(request: Request) {
  try {
    assertOrigin(request);
    const input = z
      .object({
        type: z.enum(["catalog", "fortnite"]),
        gameId: z.string().optional(),
        providerId: z.string().optional(),
      })
      .strict()
      .parse(await readJson(request));
    const admin = await requireAdmin(
      input.type === "catalog" ? "catalog" : "fortnite",
    );
    if (input.type === "catalog" && !input.gameId) {
      const jobId = await queueCatalogSync(admin.id, false, input.providerId);
      await processCatalogBatch();
      return Response.json(
        {
          ok: true,
          jobId,
          message:
            "Catalog sync queued; the worker continues remaining batches.",
        },
        { status: 202 },
      );
    }
    if (input.type === "catalog") await syncCatalog(admin.id, input.gameId);
    else await refreshShop();
    return Response.json({ ok: true });
  } catch (error) {
    return apiError(error);
  }
}
