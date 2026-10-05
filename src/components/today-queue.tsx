import Link from "next/link";
import type { State } from "@/lib/types";
import { orderNextStep, orderStage } from "@/lib/order-stage";
import { todaySections } from "@/lib/today";
import { etb } from "@/lib/utils";
import { PaymentQuickReview } from "./portal-admin";

const ACTION_LABEL = {
  payment: "Open",
  ready: "Deliver",
  problem: "Resolve",
  review: "Review",
} as const;

function ageLabel(iso: string): string {
  const hours = Math.max(0, Math.floor((Date.now() - Date.parse(iso)) / 3_600_000));
  return hours < 1 ? "just now" : hours < 48 ? `${hours} h ago` : `${Math.floor(hours / 24)} days ago`;
}

/**
 * The admin home. One list, always in the same order: payments to check,
 * orders ready to deliver, problems, then requests to review. One customer's
 * open orders sit together, and the common action is one tap.
 */
export function TodayQueue({
  state: s,
  canReviewPayments,
}: {
  state: State;
  canReviewPayments: boolean;
}) {
  const sections = todaySections(s),
    total = sections.reduce((n, x) => n + x.count, 0),
    first = sections.flatMap((x) => x.groups).flatMap((g) => g.items)[0],
    waiting = s.orders.filter((o) => orderStage(s, o) === "waiting").length;
  return (
    <>
      <div className="admin-heading queue-heading">
        <div>
          <span className="eyebrow">TODAY</span>
          <h1>{total ? `${total} ${total === 1 ? "order needs" : "orders need"} you` : "You’re all caught up"}</h1>
          <p>
            {total
              ? "Work from the top: payments first, then deliveries, then problems."
              : "Nothing needs your attention right now."}
            {waiting > 0 ? ` ${waiting} more ${waiting === 1 ? "order is" : "orders are"} waiting on customers.` : ""}
          </p>
        </div>
        <div className="today-heading-actions">
          {first && (
            <Link prefetch={false} className="button button-primary" href={first.href}>
              Start with {first.order.orderNumber} →
            </Link>
          )}
          <Link prefetch={false} className="button button-outline" href="/admin/orders">
            All orders
          </Link>
        </div>
      </div>
      <div className="today-sections">
        {sections
          .filter((section) => section.count > 0)
          .map((section) => (
            <section
              className="panel today-section"
              key={section.stage}
              aria-label={section.title}
              data-stage={section.stage}
            >
              <header className="today-section-head">
                <h2>
                  {section.title} <span className="today-count">{section.count}</span>
                </h2>
                <small>{section.hint}</small>
              </header>
              {section.groups.map((group) => (
                <div className="today-customer" key={group.customerKey}>
                  <div className="today-customer-head">
                    <strong>{group.customerName}</strong>
                    {group.items.length > 1 && (
                      <small>{group.items.length} open orders</small>
                    )}
                  </div>
                  {group.items.map((item) => (
                    <div className="today-row" key={item.order.id}>
                      <div className="today-row-main">
                        <Link prefetch={false} href={item.href}>
                          <strong>{item.order.productTitleSnapshot}</strong>
                        </Link>
                        <small>
                          {item.order.orderNumber} · {etb(item.order.etbTotal)} ·{" "}
                          {ageLabel(item.order.createdAt)}
                        </small>
                        <small className="today-next">{orderNextStep(s, item.order)}</small>
                        {item.sharedPaymentWith && (
                          <small className="muted">
                            Same payment as {item.sharedPaymentWith}
                          </small>
                        )}
                      </div>
                      <div className="today-actions">
                        {item.verification && canReviewPayments && (
                          <PaymentQuickReview
                            verificationId={item.verification.id}
                            status={item.verification.status}
                            reference={item.verification.transactionReference}
                            amount={item.verification.expectedAmountEtb}
                            sender={item.verification.senderName ?? null}
                            source="the Today list"
                          />
                        )}
                        <Link
                          prefetch={false}
                          className="button button-outline button-sm"
                          href={item.href}
                        >
                          {ACTION_LABEL[item.stage]} →
                        </Link>
                      </div>
                    </div>
                  ))}
                </div>
              ))}
            </section>
          ))}
      </div>
      {!total && (
        <div className="empty-state">
          <h2>You’re up to date.</h2>
          <p>No orders need attention right now.</p>
        </div>
      )}
    </>
  );
}
