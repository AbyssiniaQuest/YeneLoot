import Link from "next/link";
import type { CustomerOpenOrder } from "@/lib/today";

/** The same customer's other open orders, one tap away, so they can be answered together. */
export function CustomerOrdersCard({ orders }: { orders: CustomerOpenOrder[] }) {
  if (!orders.length) return null;
  return (
    <section className="panel customer-orders-card" aria-label="This customer's other open orders">
      <span className="eyebrow">SAME CUSTOMER</span>
      <h4>
        {orders.length} other open {orders.length === 1 ? "order" : "orders"}
      </h4>
      {orders.map((o) => (
        <Link prefetch={false} key={o.orderId} href={o.href} className="customer-order-row">
          <span>
            <strong>{o.orderNumber}</strong>
            <small>{o.productTitle}</small>
          </span>
          <span
            className={`status-badge status-badge-${o.needsAction ? "yellow" : "gray"}`}
          >
            {o.stageTitle}
          </span>
        </Link>
      ))}
    </section>
  );
}
