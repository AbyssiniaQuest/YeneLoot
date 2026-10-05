import Link from "next/link";
import { customerPage } from "@/server/portal-page";
import { readOperationalState as readState } from "@/server/repository";
import { unreadCount } from "@/lib/portal-workflow";
import { isGeneratedLoginEmail } from "@/lib/customer-identity";
export default async function Account() {
  const customer = await customerPage(),
    s = await readState(),
    orders = s.orders.filter((o) => o.customerId === customer.id),
    chats = s.conversations.filter((c) => c.customerId === customer.id),
    active = orders.filter(
      (o) =>
        !["COMPLETED", "CANCELLED", "FAILED", "REFUNDED"].includes(o.status),
    );
  // A username-only account has no real email yet: invite the customer to add
  // one now or at any later time (it also makes password recovery possible).
  const loginMapping = s.customerAuth.find((a) => a.customerId === customer.id),
    needsEmail =
      !loginMapping?.recoveryEmail ||
      isGeneratedLoginEmail(loginMapping.recoveryEmail);
  return (
    <>
      {needsEmail && (
        <section className="panel form-stack" aria-label="Add an email">
          <h2>Add an email to your account</h2>
          <p>
            You signed up with a username only, so we can&apos;t reset your
            password if you forget it. Add and verify an email whenever you
            like. Your username and password keep working.
          </p>
          <div className="portal-actions">
            <Link
              prefetch={false}
              className="button button-primary"
              href="/account/security"
            >
              Add email
            </Link>
          </div>
        </section>
      )}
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
