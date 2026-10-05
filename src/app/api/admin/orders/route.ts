import { assertOrigin, requireAdmin } from "@/server/auth";
import { mutateState } from "@/server/repository";
import { updateOrder } from "@/lib/orders";
import { claimConversationForStaff } from "@/lib/portal-workflow";
import { orderActionSchema } from "@/lib/validation";
import { apiError, readJson } from "@/server/http";
export async function POST(request: Request) {
  try {
    assertOrigin(request);
    const admin = await requireAdmin("orders"),
      input = orderActionSchema.parse(await readJson(request));
    const order = await mutateState((state) => {
      const updated = updateOrder(state, input, admin);
      // Acting on an order takes its conversation when nobody has it yet.
      if (["assign-seller", "complete", "processing", "verify-friendship", "record-friendship", "approve-availability"].includes(input.action))
        claimConversationForStaff(state, [updated.id], admin.id);
      return updated;
    });
    return Response.json({ ok: true, status: order.status });
  } catch (error) {
    return apiError(error);
  }
}
