import { z } from "zod";
import { assertOrigin, requireAdmin } from "@/server/auth";
import { mutateState } from "@/server/repository";
import { apiError, readJson } from "@/server/http";

const bodySchema = z
  .object({
    sellerAccountId: z.string().min(1),
    status: z.enum(["ACTIVE", "PAUSED"]),
  })
  .strict();

export async function POST(request: Request) {
  try {
    assertOrigin(request);
    const admin = await requireAdmin("fortnite");
    const json = await readJson(request);
    const input = bodySchema.parse(json);

    await mutateState((s) => {
      const target = s.sellerAccounts.find(
        (a) => a.id === input.sellerAccountId,
      );
      if (!target) {
        throw new Error("Seller account not found");
      }
      const beforeStatus = target.status;
      target.status = input.status;
      target.acceptNewOrders = input.status === "ACTIVE";
      target.updatedAt = new Date().toISOString();

      s.auditLogs.push({
        id: crypto.randomUUID(),
        adminId: admin.id,
        action: "UPDATE_SELLER_STATUS",
        entityType: "sellerAccounts",
        entityId: target.id,
        beforeJson: {
          status: beforeStatus,
          acceptNewOrders: beforeStatus === "ACTIVE",
        },
        afterJson: {
          status: target.status,
          acceptNewOrders: target.acceptNewOrders,
        },
        createdAt: target.updatedAt,
      });
    });

    return Response.json(
      {
        ok: true,
        status: input.status,
        message: `Account is now ${input.status === "ACTIVE" ? "Active (accepting orders)" : "Paused (new orders paused)"}.`,
      },
      { headers: { "Cache-Control": "no-store" } },
    );
  } catch (error) {
    return apiError(error);
  }
}
