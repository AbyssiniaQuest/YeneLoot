import { z } from "zod";
import { assertOrigin, requireAdmin } from "@/server/auth";
import { syncAccountAllMetrics } from "@/server/epic/client";
import { apiError, readJson } from "@/server/http";

const bodySchema = z
  .object({
    sellerAccountId: z.string().min(1),
  })
  .strict();

export async function POST(request: Request) {
  try {
    assertOrigin(request);
    await requireAdmin("fortnite");
    const json = await readJson(request);
    const input = bodySchema.parse(json);

    const result = await syncAccountAllMetrics(input.sellerAccountId);

    return Response.json(result, {
      headers: { "Cache-Control": "no-store" },
    });
  } catch (error) {
    return apiError(error);
  }
}
