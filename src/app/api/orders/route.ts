import { cookies } from "next/headers";
import { currentCustomer } from "@/server/customer-auth";
import { attachOrder } from "@/lib/portal-workflow";
import { assertOrigin, sign } from "@/server/auth";
import {
  isDemo,
  mutateState,
  readOperationalState,
} from "@/server/repository";
import { createOrder, type GiftOrderContext } from "@/lib/orders";
import { activeSaleEndsAtMs, giftWaitHours } from "@/lib/gift-schedule";
import { liveGiftFacts } from "@/server/gift-facts";
import { checkoutSchema } from "@/lib/validation";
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
    const input = checkoutSchema.parse(await readJson(request));
    // Per address (generous: many customers share one carrier address), then
    // per typed name AND address, then a site-wide circuit breaker far above
    // normal traffic. A typed name alone never blocks anyone.
    await limitRequest(request, {
      key: "orders",
      perIp: [60, 600],
      subject: (input.telegramUsername || input.epicUsername).toLowerCase(),
      perSubject: [5, 600],
      global: [600, 60],
    });
    const token = sign(`order:${input.idempotencyKey}`);
    const customer = await currentCustomer();
    const verified = await verifyCheckoutPrices(
      input.orderType === "GAME" &&
        !(await existingCheckout(input.idempotencyKey))
        ? [input.productId]
        : [],
    );
    // Item Shop gifts (and games on a timed sale) need to know, before the
    // order is saved, how the customer stands with our gifting accounts.
    const state = await readOperationalState();
    const saleEnd = verified[0] ? activeSaleEndsAtMs(verified[0].game) : null;
    const giftNeeded =
      input.orderType === "FORTNITE_GIFT" ||
      (input.orderType === "GAME" &&
        saleEnd !== null &&
        saleEnd - Date.now() < (giftWaitHours(state.settings) + 24) * 3_600_000);
    const gift: GiftOrderContext | undefined =
      giftNeeded && !(await existingCheckout(input.idempotencyKey))
        ? {
            facts: await liveGiftFacts(input.epicUsername),
            planned: [],
          }
        : undefined;
    const order = await mutateState((state) => {
      if (!state.orders.some((o) => o.idempotencyKey === input.idempotencyKey))
        applyVerifiedPrices(state, verified);
      const order = createOrder(state, input, token, new Date(), undefined, gift);
      if (customer) attachOrder(state, order, customer);
      return order;
    }, { gameIds: input.orderType === "GAME" ? [input.productId] : [] });
    (await cookies()).set(`yl-order-${order.id}`, token, {
      httpOnly: true,
      // Lax, not strict: the cookie must arrive on the redirect back from
      // Google or an email link, or the guest order cannot be claimed.
      sameSite: "lax",
      secure: !isDemo(),
      path: "/",
      maxAge: 86400 * 30,
    });
    return Response.json(
      {
        id: order.id,
        orderNumber: order.orderNumber,
        total: order.etbTotal,
        nextUrl: customer
          ? `/account/orders/${order.id}/payment`
          : `/account/login?next=${encodeURIComponent(`/account/orders/${order.id}/payment`)}`,
      },
      { status: 201, headers: { "Cache-Control": "no-store" } },
    );
  } catch (error) {
    return rateLimitResponse(error) ?? apiError(error);
  }
}
