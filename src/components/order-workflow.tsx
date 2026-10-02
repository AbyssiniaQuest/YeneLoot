import Link from "next/link";
import type { State, Order } from "@/lib/types";
import {
  approvalFor,
  availabilityApproved,
  matchingRelationships,
  orderQueue,
  queueCategories,
} from "@/lib/manual-workflow";
import { etb } from "@/lib/utils";
import {
  ApprovalActions,
  ReturningFriendshipActions,
} from "./workflow-actions";
export function CustomerApproval({
  state: s,
  order: o,
}: {
  state: State;
  order: Order;
}) {
  if (["COMPLETED", "REFUNDED"].includes(o.status)) return null;
  if (["CANCELLED", "FAILED"].includes(o.status))
    return (
      <section className="panel approval-status">
        <h2>
          {o.status === "CANCELLED"
            ? "This item was cancelled"
            : "Delivery needs attention"}
        </h2>
        <p>
          {approvalFor(s, o)?.status === "DECLINED"
            ? approvalFor(s, o)?.note
            : o.failureReason ||
              "Contact our team with your order number for help."}
        </p>
      </section>
    );
  const a = approvalFor(s, o),
    approved = availabilityApproved(s, o),
    expired = a?.status === "APPROVED" && !approved;
  return (
    <section
      className={`panel approval-status ${approved ? "is-approved" : ""}`}
    >
      <span className="eyebrow">YOUR NEXT STEP</span>
      <h2>
        {approved
          ? "Availability approved"
          : a?.status === "DECLINED"
            ? "This item is unavailable"
            : expired
              ? "We need to recheck availability"
              : "Let’s confirm availability"}
      </h2>
      <p>
        {approved
          ? s.settings.approvalApprovedText
          : s.settings.approvalPendingText}
      </p>
      {a?.note && <p className="staff-message">{a.note}</p>}
      {approved &&
        a?.expiresAt &&
        !["VERIFIED", "REFUNDED"].includes(o.paymentStatus) && (
          <small>
            Payment approval valid until{" "}
            {new Date(a.expiresAt).toLocaleString("en-GB", {
              timeZone: s.settings.timezone,
            })}{" "}
            ({s.settings.timezone}).
          </small>
        )}
      {!approved && a?.status !== "DECLINED" && (
        <a className="button button-primary" href="#order-contact">
          Contact the team
        </a>
      )}
    </section>
  );
}
export function AdminOrderWorkflow({
  state: s,
  order: o,
}: {
  state: State;
  order: Order;
}) {
  const a = approvalFor(s, o),
    relationships = matchingRelationships(s, o),
    closed = ["COMPLETED", "CANCELLED", "REFUNDED"].includes(o.status),
    parent = s.requestItems.find((i) => i.orderId === o.id),
    request = s.purchaseRequests.find((r) => r.id === parent?.requestId);
  return (
    <>
      {request && (
        <Link prefetch={false}
          className="request-parent-link"
          href={`/admin/requests/${request.id}`}
        >
          Part of request {request.requestNumber} · View all items →
        </Link>
      )}
      <section className="panel form-stack">
        <div className="section-heading">
          <div>
            <span className="eyebrow">BEFORE DELIVERY</span>
            <h2>Confirm availability</h2>
          </div>
          <span className="status-badge">
            {availabilityApproved(s, o)
              ? "APPROVED"
              : a?.status === "APPROVED"
                ? "EXPIRED"
                : (a?.status ?? "PENDING")}
          </span>
        </div>
        <p>
          Check the exact item, recipient ownership, region and delivery method.
          Approval keeps this order’s price at{" "}
          <strong>{etb(o.etbTotal)}</strong> and is valid for{" "}
          {s.settings.approvalValidityHours} hours.
        </p>
        {!closed && (
          <ApprovalActions
            orderId={o.id}
            approved={availabilityApproved(s, o)}
            paid={o.paymentStatus === "VERIFIED"}
          />
        )}
        <p className="help-text">
          {a?.note ||
            "Payment is verified separately. Delivery remains blocked until availability and any required friendship checks are complete."}
        </p>
      </section>
      {relationships.length > 0 && !closed && (
        <section className="panel returning-customer">
          <span className="eyebrow">POSSIBLE RETURNING CUSTOMER</span>
          <h2>A previous friendship is on record</h2>
          <p>
            This matches the entered Epic name and region. Confirm the same
            recipient and seller are still friends in Epic before reusing it.
          </p>
          {relationships.map((r) => (
            <ReturningFriendshipActions
              key={r.id}
              orderId={o.id}
              relationshipId={r.id}
              sellerName={r.sellerDisplayNameSnapshot}
              verifiedAt={r.verifiedAt}
              compatible={
                !o.sellerAccountId ||
                o.sellerAccountId === r.sellerEpicAccountId
              }
            />
          ))}
        </section>
      )}
    </>
  );
}
export function DailyQueue({
  state: s,
  selected = "all",
  query = "",
}: {
  state: State;
  selected?: string;
  query?: string;
}) {
  const queued = s.orders
      .map((o) => ({ o, category: orderQueue(s, o) }))
      .filter((x) => x.category),
    counts = Object.fromEntries(
      queueCategories.map((c) => [
        c.id,
        queued.filter((x) => x.category === c.id).length,
      ]),
    );
  const visible = queued
    .filter(
      (x) =>
        (selected === "all" || x.category === selected) &&
        (!query ||
          [
            x.o.orderNumber,
            x.o.epicUsername,
            x.o.telegramUsername,
            x.o.supportTelegramUsernameSnapshot ?? "",
            x.o.productTitleSnapshot,
          ].some((t) => t.toLowerCase().includes(query.toLowerCase()))),
    )
    .sort((a, b) => a.o.createdAt.localeCompare(b.o.createdAt));
  return (
    <>
      <div className="admin-heading queue-heading">
        <div>
          <span className="eyebrow">YOUR DAILY WORKSPACE</span>
          <h1>What needs your attention?</h1>
          <p>
            {queued.length} open items. Start with a request and follow the next
            step.
          </p>
        </div>
        <Link prefetch={false} className="button button-outline" href="/admin/orders">
          All orders
        </Link>
      </div>
      <nav className="queue-tabs" aria-label="Daily work queue">
        <Link prefetch={false} href="/admin" className={selected === "all" ? "active" : ""}>
          <strong>{queued.length}</strong>
          <span>All open</span>
        </Link>
        {queueCategories.map((c) => (
          <Link prefetch={false}
            href={`/admin?queue=${c.id}`}
            key={c.id}
            className={selected === c.id ? "active" : ""}
          >
            <strong>{counts[c.id]}</strong>
            <span>{c.title}</span>
          </Link>
        ))}
      </nav>
      <form className="queue-search">
        <input type="hidden" name="queue" value={selected} />
        <input
          name="q"
          defaultValue={query}
          placeholder="Find an order, customer or game"
          aria-label="Search daily queue"
        />
        <button className="button button-outline">Search</button>
      </form>
      <div className="queue-cards">
        {visible.slice(0, 50).map(({ o, category }) => {
          const c = queueCategories.find((c) => c.id === category)!,
            parent = s.requestItems.find((i) => i.orderId === o.id),
            request = s.purchaseRequests.find(
              (r) => r.id === parent?.requestId,
            );
          return (
            <article className="panel queue-card" key={o.id}>
              <div className="source-row">
                <span className="status-badge">{c.title}</span>
                <small>
                  {new Date(o.createdAt).toLocaleDateString("en-GB", {
                    timeZone: s.settings.timezone,
                  })}
                </small>
              </div>
              <h2>{o.productTitleSnapshot}</h2>
              <p>
                {o.epicUsername}{" "}
                <span className="muted">· {o.orderNumber}</span>
              </p>
              {request && (
                <Link prefetch={false}
                  className="text-link"
                  href={`/admin/requests/${request.id}`}
                >
                  {request.requestNumber} · grouped request
                </Link>
              )}
              <div className="queue-card-footer">
                <strong>{etb(o.etbTotal)}</strong>
                <Link prefetch={false}
                  className="button button-primary"
                  href={`/admin/orders/${o.id}`}
                >
                  {category === "reply"
                    ? "Review request"
                    : category === "payment"
                      ? "Review payment"
                      : category === "ready"
                        ? "Deliver order"
                        : "Open next step"}{" "}
                  →
                </Link>
              </div>
            </article>
          );
        })}
      </div>
      {!visible.length && (
        <div className="empty-state">
          <h2>You’re up to date.</h2>
          <p>No orders need attention in this queue.</p>
        </div>
      )}
      {visible.length > 50 && (
        <Link prefetch={false} href="/admin/orders" className="button button-outline">
          View remaining orders
        </Link>
      )}
    </>
  );
}
export function StoreReadiness({ state: s }: { state: State }) {
  const checks = [
    {
      name: "Contact channel",
      ready: s.contactMethods.some((c) => c.type === "TELEGRAM" && c.isEnabled),
      href: "/admin/settings?section=Communication",
      detail:
        "Enable at least one Telegram support account for checkout handoff.",
    },
    {
      name: "Payment details",
      ready: s.paymentMethods.some(
        (p) =>
          p.isEnabled &&
          !/demo|not configured/i.test(
            p.accountName + " " + p.accountIdentifier,
          ),
      ),
      href: "/admin/settings?section=Payments",
      detail: "Replace sample payment details before accepting payments.",
    },
    {
      name: "Seller accounts",
      ready: s.sellerAccounts.some(
        (a) =>
          a.isEnabled &&
          a.status === "ACTIVE" &&
          a.acceptNewOrders &&
          !/demo|sample|development/i.test(a.label + " " + a.notes),
      ),
      href: "/admin/epic-accounts",
      detail: "Add your real Epic seller accounts.",
    },
  ];
  const incomplete = checks.filter((c) => !c.ready);
  if (!incomplete.length) return null;
  return (
    <details className="panel readiness-panel">
      <summary>Store setup · {incomplete.length} things to finish</summary>
      {incomplete.map((c) => (
        <Link prefetch={false} className="readiness-row" key={c.name} href={c.href}>
          <div>
            <strong>{c.name}</strong>
            <p>{c.detail}</p>
          </div>
          <span>Set up →</span>
        </Link>
      ))}
    </details>
  );
}
