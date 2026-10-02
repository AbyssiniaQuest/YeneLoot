import { z } from "zod";
import { assertOrigin, requireAdmin } from "@/server/auth";
import { syncAndPersistVbucks } from "@/server/epic/client";
import { apiError, readJson } from "@/server/http";

const bodySchema = z
  .object({
    sellerAccountId: z.string().optional(),
    accountId: z.string().optional(),
  })
  .strict()
  .optional();

export async function POST(request: Request) {
  try {
    assertOrigin(request);
    await requireAdmin("fortnite");
    const json = await readJson(request).catch(() => ({}));
    const input = bodySchema.parse(json) || {};

    const result = await syncAndPersistVbucks(input.sellerAccountId);

    return Response.json(
      {
        ok: true,
        vbucks: result.vbucks,
        breakdown: result.breakdown,
        accountId: result.accountId,
        syncedAt: result.syncedAt,
        message: `V-Bucks balance updated: ${result.vbucks != null ? result.vbucks.toLocaleString() : "unknown"} V-Bucks`,
      },
      { headers: { "Cache-Control": "no-store" } },
    );
  } catch (error) {
    return apiError(error);
  }
}
