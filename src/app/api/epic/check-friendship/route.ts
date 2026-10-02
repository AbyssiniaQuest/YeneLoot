import { z } from "zod";
import { assertOrigin, sign } from "@/server/auth";
import { consumeRateLimit } from "@/server/repository";
import { apiError, readJson } from "@/server/http";
import { checkCustomerFriendship } from "@/server/epic/friends-service";

const requestSchema = z
  .object({
    customerEpicUsername: z
      .string()
      .trim()
      .min(2, "Epic display name must be at least 2 characters")
      .max(32, "Epic display name cannot exceed 32 characters"),
  })
  .strict();

export async function POST(request: Request) {
  try {
    assertOrigin(request);

    const input = requestSchema.parse(await readJson(request));

    // Rate-limiting safeguards: 30 lookups per minute per IP, 15 per username
    const ip =
      request.headers.get("x-real-ip") ||
      request.headers.get("x-forwarded-for")?.split(",")[0]?.trim() ||
      "local";
    await consumeRateLimit(`epic-check-ip:${sign(ip)}`, 30, 60000);
    await consumeRateLimit(
      `epic-check-user:${input.customerEpicUsername.toLowerCase()}`,
      15,
      60000,
    );

    const result = await checkCustomerFriendship(input.customerEpicUsername);

    return Response.json(result, {
      headers: { "Cache-Control": "private, no-store" },
    });
  } catch (error) {
    return apiError(error);
  }
}
