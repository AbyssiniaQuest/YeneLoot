import Link from "next/link";
import { customerPage } from "@/server/portal-page";
import { readOperationalState as readState } from "@/server/repository";
import { etb, label } from "@/lib/utils";
export default async function Orders({
  searchParams,
}: {
  searchParams: Promise<{ notice?: string }>;
}) {
  const query = await searchParams,
    customer = await customerPage("/account/orders"),
    s = await readState(),
    orders = s.orders
      .filter((o) => o.customerId === customer.id)
      .sort((a, b) => b.createdAt.localeCompare(a.createdAt));
  return (
    <section className="panel">
      {query.notice === "order-not-found" && (
        <p className="notice" role="status">
          We couldn&apos;t find that order on this account. If you just placed
          it as a guest, open it from the same browser, or message support
          with your order number and we&apos;ll link it for you.
        </p>
      )}
      <h2>Your orders</h2>
      <p>Payment, delivery and chat history for every purchase.</p>
      {orders.map((o) => (
        <Link prefetch={false}
          className="portal-row"
          href={`/account/orders/${o.id}`}
          key={o.id}
        >
          <span>
            <strong>{o.productTitleSnapshot}</strong>
            <small>
              {o.orderNumber} · {label(o.status)}
            </small>
          </span>
          <span>
            {etb(o.etbTotal)}
            <small>{label(o.paymentStatus)}</small>
          </span>
        </Link>
      ))}
      {!orders.length && (
        <div className="empty-state">
          <h3>No orders yet</h3>
          <Link prefetch={false} href="/games">Find your next game</Link>
        </div>
      )}
    </section>
  );
}
