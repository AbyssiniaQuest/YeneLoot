import { z } from "zod";
import { assertOrigin, requireAdmin } from "@/server/auth";
import { syncAccountFriendList } from "@/server/epic/friends-service";
import { apiError, readJson } from "@/server/http";

const bodySchema = z
  .object({
    sellerAccountId: z.string().optional(),
  })
  .strict()
  .optional();

export async function POST(request: Request) {
  try {
    assertOrigin(request);
    await requireAdmin("fortnite");
    const json = await readJson(request).catch(() => ({}));
    const input = bodySchema.parse(json) || {};

    const result = await syncAccountFriendList(input.sellerAccountId);

    return Response.json(
      {
        ok: true,
        friendsCount: result.friendsCount,
        acceptedCount: result.acceptedCount,
        syncedAt: result.syncedAt,
        botUsername: result.botUsername,
        message:
          result.acceptedCount > 0
            ? `Friend list synced! Auto-accepted ${result.acceptedCount} incoming request(s). Total friends: ${result.friendsCount}.`
            : `Friend list up to date. Total friends: ${result.friendsCount}.`,
      },
      { headers: { "Cache-Control": "no-store" } },
    );
  } catch (error) {
    return apiError(error);
  }
}
