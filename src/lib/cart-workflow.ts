import { z } from "zod";
import type { State } from "./types";
import { checkoutSchema } from "./validation";
import {
  createOrder,
  resolveProduct,
  tokenHash,
  type GiftOrderContext,
} from "./orders";
import {
  allowedIdentity,
  productRequirements,
  activeFriendship,
} from "./epic-workflow";
import type { CartLine } from "./workflow-types";
import { defaultFlags } from "./epic-defaults";
import type { RequirementFlags } from "./epic-types";
import { nextTelegramContact } from "./support-routing";
import { MAX_CART_LINES } from "./cart-limits";
export const cartLinesSchema = z
  .array(
    z
      .object({
        type: z.enum(["GAME", "FORTNITE_GIFT", "VBUCKS_SERVICE"]),
        productId: z.string().min(1).max(200),
      })
      .strict(),
  )
  .min(1)
  .max(MAX_CART_LINES)
  .refine(
    (lines) =>
      new Set(lines.map((l) => l.type + ":" + l.productId)).size ===
      lines.length,
    "Each product can be requested once for this gaming account",
  );
export const requestSchema = z
  .object({ lines: cartLinesSchema, customer: checkoutSchema })
  .strict();
export function quoteCart(s: State, lines: CartLine[]) {
  const validated = cartLinesSchema.parse(lines);
  const products = validated.map((line) => {
    try {
      const p = resolveProduct(s, line.type, line.productId);
      return {
        ...p,
        type: line.type,
        requirements: productRequirements(s, line.type, p.id, p.mode),
      };
    } catch {
      throw new Error(
        "An item in your cart is no longer available. Remove unavailable items and try again.",
      );
    }
  });
  const requirements = Object.fromEntries(
    Object.keys(defaultFlags).map((key) => [
      key,
      products.some((p) => p.requirements[key as keyof RequirementFlags]),
    ]),
  ) as RequirementFlags;
  return {
    products,
    requirements,
    total: products.reduce((sum, p) => sum + p.total, 0),
  };
}
export function createPurchaseRequest(
  s: State,
  raw: z.infer<typeof requestSchema>,
  token: string,
  now = new Date(),
  gift?: GiftOrderContext,
) {
  const input = requestSchema.parse(raw),
    existing = s.purchaseRequests.find(
      (r) => r.idempotencyKey === input.customer.idempotencyKey,
    );
  if (existing) {
    if (existing.accessTokenHash !== tokenHash(token))
      throw new Error("Duplicate request");
    return existing;
  }
  for (const identity of input.customer.linkedIdentities ?? []) {
    if (
      !s.identityPlatforms.some(
        (p) => p.id === identity.platformId && p.isEnabled && p.code !== "EPIC",
      )
    )
      throw new Error(
        "A selected gaming identity platform is unavailable. Refresh and try again.",
      );
  }
  const quote = quoteCart(s, input.lines),
    support = nextTelegramContact(s),
    stamp = now.toISOString(),
    sequence =
      s.purchaseRequests.reduce(
        (n, r) => Math.max(n, Number(r.requestNumber.split("-").at(-1)) || 0),
        0,
      ) + 1;
  const request = {
    id: crypto.randomUUID(),
    requestNumber: `${s.settings.orderPrefix}-R-${new Intl.DateTimeFormat("en", { timeZone: s.settings.timezone, year: "numeric" }).format(now)}-${String(sequence).padStart(6, "0")}`,
    idempotencyKey: input.customer.idempotencyKey,
    accessTokenHash: tokenHash(token),
    totalEtbSnapshot: quote.total,
    createdAt: stamp,
    updatedAt: stamp,
  };
  if (
    input.customer.expectedTotal !== undefined &&
    Math.abs(quote.total - input.customer.expectedTotal) > 0.005
  )
    throw new Error(
      "The cart price changed. Refresh your cart and review the updated total.",
    );
  for (const [index, p] of quote.products.entries()) {
    const linked = input.customer.linkedIdentities?.filter((i) => {
      const platform = s.identityPlatforms.find((x) => x.id === i.platformId);
      return platform && allowedIdentity(platform, p.requirements);
    });
    const order = createOrder(
      s,
      {
        ...input.customer,
        expectedTotal: p.total,
        orderType: p.type,
        productId: p.id,
        linkedIdentities: linked,
        idempotencyKey: crypto.randomUUID(),
      },
      token,
      now,
      support,
      gift,
    );
    s.requestItems.push({
      id: crypto.randomUUID(),
      requestId: request.id,
      orderId: order.id,
      position: index,
      createdAt: stamp,
    });
  }
  s.purchaseRequests.push(request);
  return request;
}
export function requestOrders(s: State, id: string) {
  return s.requestItems
    .filter((i) => i.requestId === id)
    .sort((a, b) => a.position - b.position)
    .map((i) => s.orders.find((o) => o.id === i.orderId)!)
    .filter(Boolean);
}
export function requestMessage(s: State, id: string) {
  const request = s.purchaseRequests.find((r) => r.id === id);
  if (!request) throw new Error("Request not found");
  const orders = requestOrders(s, id),
    ids = new Set(orders.map((o) => o.id)),
    identities = [
      ...new Map(
        s.gamingIdentities
          .filter((i) => ids.has(i.orderId))
          .map((i) => [i.platformId + ":" + i.username, i]),
      ).values(),
    ];
  const names = identities
    .map(
      (i) => `${i.customPlatformName || i.platformNameSnapshot}: ${i.username}`,
    )
    .join("\n");
  const items = orders
    .map((o, i) => {
      const f = activeFriendship(s, o);
      return `${i + 1}. ${o.productTitleSnapshot}\nItem order: ${o.orderNumber}\nPrice: ${o.etbTotal.toLocaleString("en-US")} ETB\nStatus: ${o.status.replaceAll("_", " ")}${f ? `\nSeller Epic: ${f.sellerDisplayNameSnapshot}\nFriend request: ${f.sentAt ?? "Not recorded"}` : ""}`;
    })
    .join("\n\n");
  return `Hello ${s.settings.storeName},\n\nPlease review my request: ${request.requestNumber}\n${names}\n\n${items}\n\nRequested total: ${request.totalEtbSnapshot.toLocaleString("en-US")} ETB\nPlease confirm the available items and payment amount before I pay.`;
}
