import { cookies } from "next/headers";
import { currentCustomer } from "@/server/customer-auth";
import { attachOrder } from "@/lib/portal-workflow";
import { assertOrigin, sign } from "@/server/auth";
import { mutateState, consumeRateLimit, isDemo } from "@/server/repository";
import type { GiftOrderContext } from "@/lib/orders";
import { liveGiftFacts } from "@/server/gift-facts";
import {
  requestSchema,
  createPurchaseRequest,
  requestOrders,
} from "@/lib/cart-workflow";
import { apiError, readJson } from "@/server/http";
import {
  verifyCheckoutPrices,
  applyVerifiedPrices,
  existingCheckout,
} from "@/server/catalog-prices";
export async function POST(request: Request) {
  try {
    assertOrigin(request);
    const input = requestSchema.parse(await readJson(request));
    await consumeRateLimit("requests-global", 60, 60000);
    await consumeRateLimit(
      `requests:${(input.customer.telegramUsername || input.customer.epicUsername).toLowerCase()}`,
      5,
      600000,
    );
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
      sameSite: "strict" as const,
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
    return apiError(e);
  }
}
