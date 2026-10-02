import Link from "next/link";
import { customerPage } from "@/server/portal-page";
import { readOperationalState as readState } from "@/server/repository";
import { unreadCount } from "@/lib/portal-workflow";
export default async function Account() {
  const customer = await customerPage(),
    s = await readState(),
    orders = s.orders.filter((o) => o.customerId === customer.id),
    chats = s.conversations.filter((c) => c.customerId === customer.id),
    active = orders.filter(
      (o) =>
        !["COMPLETED", "CANCELLED", "FAILED", "REFUNDED"].includes(o.status),
    );
  return (
    <>
      <div className="portal-stats">
        <Link prefetch={false} className="panel" href="/account/orders">
          <strong>{active.length}</strong>
          <span>Active orders</span>
        </Link>
        <Link prefetch={false} className="panel" href="/account/chats">
          <strong>
            {chats.reduce((n, c) => n + unreadCount(s, c, customer.id), 0)}
          </strong>
          <span>Unread messages</span>
        </Link>
        <Link prefetch={false} className="panel" href="/account/orders">
          <strong>
            {orders.filter((o) => o.status === "COMPLETED").length}
          </strong>
          <span>Completed orders</span>
        </Link>
      </div>
      <section className="panel form-stack">
        <span className="eyebrow">EVERY STEP, IN ONE PLACE</span>
        <h2>From checkout to your next game.</h2>
        <p>
          Your orders keep their confirmed prices, gaming account details,
          payment updates and delivery conversations. Our team handles
          fulfillment personally.
        </p>
        <div className="portal-actions">
          <Link prefetch={false}
            className="button button-primary"
            href={active.length ? `/account/orders/${active[0].id}` : "/games"}
          >
            {active.length ? "Continue your latest order" : "Explore games"}
          </Link>
          <Link prefetch={false} href="/account/support">Get help</Link>
        </div>
      </section>
    </>
  );
}
