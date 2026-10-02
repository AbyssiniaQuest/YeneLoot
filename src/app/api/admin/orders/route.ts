import { assertOrigin, requireAdmin } from "@/server/auth";
import { mutateState } from "@/server/repository";
import { updateOrder } from "@/lib/orders";
import { orderActionSchema } from "@/lib/validation";
import { apiError, readJson } from "@/server/http";
export async function POST(request: Request) {
  try {
    assertOrigin(request);
    const admin = await requireAdmin("orders"),
      input = orderActionSchema.parse(await readJson(request));
    const order = await mutateState((state) =>
      updateOrder(state, input, admin),
    );
    return Response.json({ ok: true, status: order.status });
  } catch (error) {
    return apiError(error);
  }
}
