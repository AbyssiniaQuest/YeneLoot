import { assertOrigin } from "@/server/auth";
import { requireCustomer, claimGuestOrders } from "@/server/customer-auth";
import { limitRequest, rateLimitResponse } from "@/server/route-limits";
import { apiError } from "@/server/http";
export async function POST(request: Request) {
  try {
    assertOrigin(request);
    const customer = await requireCustomer();
    await limitRequest(request, { key: "claim", userId: customer.id, perUser: [20, 600], perIp: [120, 600] });
    const claimed = await claimGuestOrders(customer);
    return Response.json({ ok: true, claimed });
  } catch (error) {
    return rateLimitResponse(error) ?? apiError(error);
  }
}
