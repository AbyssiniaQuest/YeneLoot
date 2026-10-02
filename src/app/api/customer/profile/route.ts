import { z } from "zod";
import { assertOrigin } from "@/server/auth";
import { requireCustomer, customerUsername } from "@/server/customer-auth";
import { mutateState } from "@/server/repository";
import { apiError, readJson } from "@/server/http";
export async function POST(request: Request) {
  try {
    assertOrigin(request);
    const profile = await requireCustomer();
    const input = z
      .object({
        username: customerUsername,
        displayName: z.string().trim().max(80),
        telegramUsername: z.string().trim().max(33),
        phone: z.string().trim().max(30),
        gamingAccounts: z
          .array(
            z
              .object({
                platformId: z.string().max(100),
                username: z.string().trim().min(1).max(64),
                customPlatformName: z.string().max(60).optional(),
              })
              .strict(),
          )
          .max(10),
      })
      .strict()
      .parse(await readJson(request));
    await mutateState((s) => {
      if (
        s.customerProfiles.some(
          (p) => p.id !== profile.id && p.username === input.username,
        )
      )
        throw new Error("That username is unavailable");
      if (
        new Set(input.gamingAccounts.map((a) => a.platformId)).size !==
          input.gamingAccounts.length ||
        input.gamingAccounts.some(
          (a) =>
            !s.identityPlatforms.some(
              (p) => p.id === a.platformId && p.isEnabled,
            ),
        )
      )
        throw new Error("Choose each supported gaming platform once");
      Object.assign(
        s.customerProfiles.find((p) => p.id === profile.id)!,
        input,
        { usernamePending: false, updatedAt: new Date().toISOString() },
      );
    });
    return Response.json({ ok: true });
  } catch (error) {
    return apiError(error);
  }
}
