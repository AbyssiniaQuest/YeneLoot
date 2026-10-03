import { z } from "zod";
import { assertOrigin, requireAdmin } from "@/server/auth";
import { toggleAccountVisibility } from "@/server/epic/client";
import { apiError, readJson } from "@/server/http";

const bodySchema = z
  .object({
    sellerAccountId: z.string().min(1),
    isHidden: z.boolean(),
  })
  .strict();

export async function POST(request: Request) {
  try {
    assertOrigin(request);
    const admin = await requireAdmin("fortnite");
    const json = await readJson(request);
    const input = bodySchema.parse(json);

    const account = await toggleAccountVisibility(
      input.sellerAccountId,
      input.isHidden,
      admin.id,
    );

    // Return only what the admin UI needs; never echo device credentials.
    return Response.json(
      {
        ok: true,
        account: {
          id: account.id,
          displayName: account.displayName,
          isHidden: account.isHidden,
          isEnabled: account.isEnabled,
          isActive: account.isActive,
          isPrimary: account.isPrimary,
          status: account.status,
          acceptNewOrders: account.acceptNewOrders,
        },
        message: input.isHidden
          ? `${account.displayName} is now hidden from customers.`
          : `${account.displayName} is now visible to customers.`,
      },
      { headers: { "Cache-Control": "no-store" } },
    );
  } catch (error) {
    return apiError(error);
  }
}
