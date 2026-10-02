import { assertOrigin } from "@/server/auth";
import { requireCustomer, claimGuestOrders } from "@/server/customer-auth";
import { apiError } from "@/server/http";
export async function POST(request: Request) {
  try {
    assertOrigin(request);
    await claimGuestOrders(await requireCustomer());
    return Response.json({ ok: true });
  } catch (error) {
    return apiError(error);
  }
}
