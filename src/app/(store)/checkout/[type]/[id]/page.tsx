import { catalogGame } from "@/server/catalog";
import { productRequirements } from "@/lib/epic-workflow";
import Link from "next/link";
import { notFound, redirect } from "next/navigation";
import { readOperationalState as readState, isDemo } from "@/server/repository";
import { resolveProduct } from "@/lib/orders";
import type { OrderType } from "@/lib/types";
import { CheckoutForm } from "@/components/checkout";
import { ProductArt } from "@/components/store";
import { etb, label } from "@/lib/utils";
import { currentCustomer } from "@/server/customer-auth";
import { isCustomerVisibleBot } from "@/lib/epic-accounts";
export const metadata = {
  title: "Checkout",
  robots: { index: false, follow: false },
};
export default async function Checkout({
  params,
}: {
  params: Promise<{ type: string; id: string }>;
}) {
  const { type, id: encodedId } = await params,
    s = await readState();
  if (type === "VBUCKS_SERVICE")
    redirect(`/fortnite/vbucks/${encodeURIComponent(encodedId)}`);
  const customer = await currentCustomer();
  let id: string;
  try {
    id = decodeURIComponent(encodedId);
  } catch {
    notFound();
  }
  if(type === "GAME") { const game=await catalogGame(id,"id",s); s.games=game?[game]:[]; }
  let product;
  try {
    product = resolveProduct(s, type, id);
  } catch {
    notFound();
  }
  if (customer) {
    const pendingOrder = s.orders.find(
      (o) =>
        o.customerId === customer.id &&
        o.orderType === type &&
        o.productId === id &&
        o.paymentStatus !== "VERIFIED" &&
        !["CANCELLED", "FAILED", "REFUNDED", "COMPLETED"].includes(o.status),
    );
    if (pendingOrder) {
      redirect(`/account/orders/${pendingOrder.id}/payment`);
    }
  }
  // Strictly the bots customers may add: enabled, ACTIVE, accepting orders and
  // neither hidden nor archived. Toggling the Eye in admin flips these columns,
  // so the bot appears or disappears here on the next page load.
  const activeBots = s.sellerAccounts
    .filter(isCustomerVisibleBot)
    .map((a) => ({
      id: a.id,
      label: a.label,
      displayName: a.displayName,
      availableSlots: a.availableSlots ?? 5,
      nextRecoveryText: a.nextRecoveryText ?? null,
      isPrimary: Boolean(a.isPrimary),
    }));

  return (
    <>
      <Link prefetch={false}
        href={type === "GAME" ? "/games" : "/fortnite"}
        className="breadcrumb"
      >
        ← Continue exploring
      </Link>
      <div className="route-heading compact">
        <span className="eyebrow">ONE STEP CLOSER TO PLAY</span>
        <h1>Make it yours.</h1>
      </div>
      <div className="checkout-layout">
        <CheckoutForm
          product={product}
          type={type as OrderType}
          settings={s.settings}
          platforms={s.identityPlatforms
            .filter((p) => p.isEnabled || p.code === "EPIC")
            .sort((a, b) => a.sortOrder - b.sortOrder)}
          requirements={productRequirements(
            s,
            type as OrderType,
            id,
            product.mode,
          )}
          savedAccounts={customer?.gamingAccounts}
          activeBots={activeBots}
          demo={isDemo()}
        />
        <aside className="panel order-summary">
          <div className="summary-art">
            <ProductArt src={product.image} title={product.title} />
          </div>
          <span className="eyebrow">{label(type)}</span>
          <h2>{product.title}</h2>
          <div className="source-row">
            <span>Total</span>
            <strong>{etb(product.total)}</strong>
          </div>
          <p>Your final price is calculated again when you press Buy.</p>
          <hr />
          <p>
            1. Confirm your gaming account details
            <br />
            2. Sign in to save your order and view payment instructions
            <br />
            3. Submit your payment reference. Once verified, arrange delivery in
            your private order chat.
          </p>
        </aside>
      </div>
    </>
  );
}
