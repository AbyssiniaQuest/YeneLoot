import { z } from "zod";
import { assertOrigin, sign } from "@/server/auth";
import { requireCustomer } from "@/server/customer-auth";
import { consumeRateLimit, mutateState } from "@/server/repository";
import { apiError, readJson } from "@/server/http";
import { createOrder } from "@/lib/orders";
import { attachOrder } from "@/lib/portal-workflow";

const purchaseSchema = z.object({
  packageId: z.string().min(1).max(100),
  expectedTotal: z.number().finite().positive(),
  idempotencyKey: z.uuid(),
}).strict();

export async function POST(request: Request) {
  try {
    assertOrigin(request);
    const customer = await requireCustomer();
    const input = purchaseSchema.parse(await readJson(request));
    await consumeRateLimit(`vbucks-purchase:${customer.id}`, 5, 600000);
    const order = await mutateState((state) => {
      const order = createOrder(state, {
        orderType: "VBUCKS_SERVICE",
        productId: input.packageId,
        expectedTotal: input.expectedTotal,
        epicUsername: "",
        telegramUsername: "",
        identityConfirmed: true,
        acceptedPolicy: true,
        idempotencyKey: input.idempotencyKey,
        customerRegion: "ET",
      }, sign(`order:${input.idempotencyKey}`));
      attachOrder(state, order, customer);
      return order;
    });
    return Response.json({
      nextUrl: `/account/orders/${order.id}/payment`,
    }, { status: 201, headers: { "Cache-Control": "no-store" } });
  } catch (error) {
    return apiError(error);
  }
}
