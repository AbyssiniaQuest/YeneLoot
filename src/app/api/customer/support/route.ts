import { z } from "zod";
import { assertOrigin } from "@/server/auth";
import { requireCustomer } from "@/server/customer-auth";
import { consumeRateLimit, mutateState } from "@/server/repository";
import { newSupportConversation } from "@/lib/portal-workflow";
import { apiError, readJson } from "@/server/http";
import { limitRequest, rateLimitResponse } from "@/server/route-limits";
export async function POST(request: Request) {
  try {
    assertOrigin(request);
    const customer = await requireCustomer();
    await limitRequest(request, { key: "support-ip", perIp: [30, 3600] });
    await consumeRateLimit(`support:${customer.id}`, 5, 3600000);
    const input = z
      .object({
        topic: z.enum([
          "Order Help",
          "Payment",
          "Account",
          "Technical Issue",
          "Other",
        ]),
        body: z.string().trim().min(1).max(4000),
        clientMessageId: z.uuid(),
      })
      .strict()
      .parse(await readJson(request));
    const c = await mutateState((s) =>
      newSupportConversation(
        s,
        customer,
        input.topic,
        input.body,
        input.clientMessageId,
      ),
    );
    return Response.json({ id: c.id });
  } catch (error) {
    return rateLimitResponse(error) ?? apiError(error);
  }
}
