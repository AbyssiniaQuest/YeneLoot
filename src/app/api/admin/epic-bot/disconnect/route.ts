import { z } from "zod";
import { assertOrigin, requireAdmin } from "@/server/auth";
import { disconnectAccount } from "@/server/epic/client";
import { apiError, readJson } from "@/server/http";

const bodySchema = z
  .object({
    sellerAccountId: z.string().min(1),
  })
  .strict();

export async function POST(request: Request) {
  try {
    assertOrigin(request);
    const admin = await requireAdmin("fortnite");
    const json = await readJson(request);
    const input = bodySchema.parse(json);

    await disconnectAccount(input.sellerAccountId, admin.id);

    return Response.json(
      {
        ok: true,
        message: "Epic account disconnected successfully.",
      },
      { headers: { "Cache-Control": "no-store" } },
    );
  } catch (error) {
    return apiError(error);
  }
}
