import { cookies } from "next/headers";
import { currentCustomer } from "@/server/customer-auth";
import { attachOrder } from "@/lib/portal-workflow";
import { assertOrigin, sign } from "@/server/auth";
import { mutateState, isDemo } from "@/server/repository";
import type { GiftOrderContext } from "@/lib/orders";
import { liveGiftFacts } from "@/server/gift-facts";
import {
  requestSchema,
  createPurchaseRequest,
  requestOrders,
} from "@/lib/cart-workflow";
import { apiError, readJson } from "@/server/http";
import { limitRequest, rateLimitResponse } from "@/server/route-limits";
import {
  verifyCheckoutPrices,
  applyVerifiedPrices,
  existingCheckout,
} from "@/server/catalog-prices";
export async function POST(request: Request) {
  try {
    assertOrigin(request);
    const input = requestSchema.parse(await readJson(request));
    // Per address, then per typed name AND address, then a site-wide circuit
    // breaker far above normal traffic (see src/server/route-limits.ts).
    await limitRequest(request, {
      key: "requests",
      perIp: [60, 600],
      subject: (
        input.customer.telegramUsername || input.customer.epicUsername
      ).toLowerCase(),
      perSubject: [5, 600],
      global: [600, 60],
    });
    const customer = await currentCustomer();
    const verified = await verifyCheckoutPrices(
      (await existingCheckout(input.customer.idempotencyKey, true))
        ? []
        : input.lines.filter((l) => l.type === "GAME").map((l) => l.productId),
    );
    // Item Shop gifts in the cart: ask Epic once, before saving, how this
    // customer stands with our gifting accounts.
    const gift: GiftOrderContext | undefined =
      input.lines.some((l) => l.type === "FORTNITE_GIFT") &&
      !(await existingCheckout(input.customer.idempotencyKey, true))
        ? {
            facts: await liveGiftFacts(input.customer.epicUsername),
            planned: [],
          }
        : undefined;
    const token = sign(`request:${input.customer.idempotencyKey}`),
      result = await mutateState((s) => {
        if (
          !s.purchaseRequests.some(
            (r) => r.idempotencyKey === input.customer.idempotencyKey,
          )
        )
          applyVerifiedPrices(s, verified);
        const r = createPurchaseRequest(s, input, token, new Date(), gift);
        const orders = requestOrders(s, r.id);
        if (customer)
          for (const order of orders) attachOrder(s, order, customer);
        return { request: r, orders };
      }, { gameIds: input.lines.filter((line) => line.type === "GAME").map((line) => line.productId) }),
      jar = await cookies();
    const options = {
      httpOnly: true,
      // Lax, not strict: the cookie must arrive on the redirect back from
      // Google or an email link, or the guest order cannot be claimed.
      sameSite: "lax" as const,
      secure: !isDemo(),
      path: "/",
      maxAge: 86400 * 30,
    };
    jar.set(`yl-request-${result.request.id}`, token, options);
    for (const o of result.orders) jar.set(`yl-order-${o.id}`, token, options);
    const next = `/account/orders/${result.orders[0].id}/payment`;
    return Response.json(
      {
        id: result.request.id,
        requestNumber: result.request.requestNumber,
        nextUrl: customer
          ? next
          : `/account/login?next=${encodeURIComponent(next)}`,
      },
      { status: 201, headers: { "Cache-Control": "no-store" } },
    );
  } catch (e) {
    return rateLimitResponse(e) ?? apiError(e);
  }
}
