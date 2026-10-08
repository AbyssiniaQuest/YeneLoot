import { AdminOrderWorkflow } from "@/components/order-workflow";
import { PaymentReview } from "@/components/portal-admin";
import { OrderEpicAdmin } from "@/components/epic-admin";
import Link from "next/link";
import { notFound } from "next/navigation";
import { currentAdmin } from "@/server/auth";
import { readOperationalState as readState } from "@/server/repository";
import { hasPermission } from "@/lib/permissions";
import { friendshipLabel } from "@/lib/business";
import { etb, label } from "@/lib/utils";
import { AdminHeading } from "@/components/admin-views";
import { OrderActions } from "@/components/admin-forms";
import { orderQueue } from "@/lib/manual-workflow";
import { orderNextStep } from "@/lib/order-stage";
import { OrderQuickActions } from "@/components/order-quick-actions";
import { giftAdminWarnings, giftOrderNotice } from "@/lib/gift-delivery";
import {
  customerOpenOrders,
  nextOrderNeedingAction,
  stageTitle,
} from "@/lib/today";
import { unreadCount } from "@/lib/portal-workflow";
import { CustomerOrdersCard } from "@/components/customer-orders-card";

export default async function OrderDetail({
  params,
}: {
  params: Promise<{ id: string }>;
}) {
  const admin = await currentAdmin();
  if (!admin || !hasPermission(admin.role, "orders"))
    return (
      <div className="empty-state">
        <h1>Access restricted</h1>
      </div>
    );
  const { id } = await params,
    s = await readState(),
    o = s.orders.find((o) => o.id === id);
  if (!o) notFound();
  const refunds = s.refunds.filter((r) => r.orderId === id);
  const conversation = s.conversations.find((c) => c.orderId === o.id);
  const lastMessage = conversation
    ? s.chatMessages
        .filter((m) => m.conversationId === conversation.id)
        .sort((a, b) => a.createdAt.localeCompare(b.createdAt))
        .at(-1)
    : undefined;
  const unread = conversation ? unreadCount(s, conversation, admin.id) : 0;
  const nextOrder = nextOrderNeedingAction(s, o.id),
    otherOrders = customerOpenOrders(s, o);

  const verifications = s.paymentVerifications.filter(
    (p) => p.orderId === o.id || (p.orderIds && p.orderIds.includes(o.id)),
  );

  const giftNotice = giftOrderNotice(s, o, new Date(), "admin"),
    giftWarnings = giftAdminWarnings(s, o);

  const nextStep = orderNextStep(s, o),
    queue = orderQueue(s, o),
    botName = s.sellerAccounts.find((a) => a.id === o.sellerAccountId)
      ?.displayName,
    open = !["COMPLETED", "CANCELLED", "REFUNDED"].includes(o.status);

  return (
    <>
      <Link prefetch={false} href="/admin/orders" className="breadcrumb">
        ← All orders
      </Link>
      <AdminHeading
        title={`Order #${o.orderNumber}`}
        description={`${o.productTitleSnapshot} · ${label(o.orderType)} · ${new Date(o.createdAt).toLocaleString()}`}
      />

      <div className="admin-order-workspace is-slim">
        {/* Left Column: Operations, Payment Approval, Bot Fulfillment */}
        <div className="admin-order-main">
          <section className="panel order-next-action-card" aria-label="Next action">
            <div className="next-action-content">
              <span className="eyebrow">NEXT REQUIRED ACTION</span>
              <strong className="next-action-title">{nextStep}</strong>
            </div>
            {conversation && (
              <Link
                prefetch={false}
                className="button button-outline"
                href={`/admin/chats/${conversation.id}`}
                title="Open in full screen chat manager"
              >
                Full Chat Workspace ↗
              </Link>
            )}
          </section>

          {open && o.epicUsername && (
            <OrderQuickActions
              orderId={o.id}
              epicUsername={o.epicUsername}
              botName={botName}
              canComplete={queue === "ready" || o.paymentStatus === "VERIFIED"}
              needsConfirmation={Boolean(o.customerId)}
            />
          )}

          {(giftNotice || giftWarnings.length > 0) && (
            <section
              className={`panel gift-delivery-card${giftNotice?.level === "blocked" ? " is-blocked" : ""}`}
              aria-label="Item Shop delivery"
              data-testid="gift-delivery-card"
            >
              <span className="eyebrow">ITEM SHOP DELIVERY</span>
              {giftNotice && <strong>{giftNotice.message}</strong>}
              {giftWarnings.map((w) => (
                <p key={w}>{w}</p>
              ))}
            </section>
          )}

          <AdminOrderWorkflow state={s} order={o} />

          <details
            className="order-payments-section fold-card"
            open={queue === "payment"}
          >
            <summary>
              Payment · {label(o.paymentStatus)}
            </summary>
            <div className="section-title-row">
              <h2>Payment Verification</h2>
              <p>Review customer payment transfer below.</p>
            </div>
            {verifications.length > 0 ? (
              verifications.map((p) => (
                <PaymentReview
                  key={p.id}
                  payment={{
                    ...p,
                    orderNumber: o.orderNumber,
                    customerUsername: s.customerProfiles.find((c) => c.id === p.customerId)?.username,
                    methodName: s.paymentMethods.find((m) => m.id === p.paymentMethodId)?.name || "Unknown method",
                  }}
                />
              ))
            ) : (
              <div className="empty-payment-notice">
                <strong>No payment submitted by customer yet</strong>
                <span>
                  When the customer submits a transfer reference or receipt slip, the verification card and auto-check results will appear here.
                </span>
              </div>
            )}
          </details>

          <OrderEpicAdmin
            state={s}
            order={o}
            initialNow={new Date().toISOString()}
          />

          <details className="panel fold-card">
            <summary>Order details, price snapshot and refunds</summary>
          <div className="two-column">
            <div className="panel">
              <h2>Order details</h2>
              {[
                ["Status", label(o.status)],
                ["Epic username", o.epicUsername],
                ["Assigned Telegram support", o.supportTelegramUsernameSnapshot],
                ...(o.telegramUsername
                  ? [["Customer Telegram username", o.telegramUsername]]
                  : []),
                ["Phone", o.phone],
                ["Email", o.email],
                ["Region", o.customerRegion],
                ["Customer note", o.customerNotes],
                ["Payment", label(o.paymentStatus)],
                [
                  "Payment method",
                  s.paymentMethods.find((p) => p.id === o.paymentMethodId)?.name,
                ],
                ["Payment reference", o.paymentReference],
                ["Fulfillment", label(o.fulfillmentStatus)],
                ["Fulfillment mode", label(o.fulfillmentMode)],
                [
                  "Seller account",
                  s.sellerAccounts.find((a) => a.id === o.sellerAccountId)
                    ?.displayName,
                ],
                ["Friend request sent", o.friendRequestSentAt],
                ["Estimated eligibility", o.estimatedEligibilityAt],
                [
                  "Friendship status",
                  friendshipLabel(o.estimatedEligibilityAt, o.friendshipVerifiedAt),
                ],
                ["Failure reason", o.failureReason],
              ]
                .filter(([, v]) => v)
                .map(([k, v]) => (
                  <div className="source-row" key={k}>
                    <span>{k}</span>
                    <strong>{v}</strong>
                  </div>
                ))}
            </div>
            <div className="panel">
              <h2>Locked pricing snapshot</h2>
              <div className="snapshot-total">{etb(o.etbTotal)}</div>
              <p>This total stays fixed when rates or rules change.</p>
              {[
                ["Source USD", o.sourceUsdSnapshot ?? "Not applicable"],
                ["Source V-Bucks", o.sourceVbucksSnapshot ?? "Not applicable"],
                ["Exchange rate", o.exchangeRateSnapshot],
                [
                  "Pricing rule",
                  o.pricingRuleIdSnapshot ?? "Manual / service pricing",
                ],
                ["Source cost", o.sourceCostEtbSnapshot ?? "Not recorded"],
              ].map(([k, v]) => (
                <div className="source-row" key={k}>
                  <span>{k}</span>
                  <strong>{v}</strong>
                </div>
              ))}
              <h3>Refund history</h3>
              {refunds.map((r) => (
                <div key={r.id} className="record-row">
                  <span>
                    {etb(r.amountEtb)}
                    <small>
                      {r.reason} · {r.reference}
                    </small>
                  </span>
                  <span className="status-badge">{r.status}</span>
                </div>
              ))}
              {!refunds.length && <p>No refunds requested.</p>}
            </div>
          </div>
          </details>

          <details className="panel extra-order-actions">
            <summary>More actions, refunds and notes</summary>
            <OrderActions order={o} refunds={refunds} />
          </details>

          <details className="panel fold-card">
            <summary>Status history</summary>
            {s.orderHistory
              .filter((h) => h.orderId === id)
              .reverse()
              .map((h) => (
                <div className="history-row" key={h.id}>
                  <span className="status-badge">{label(h.newStatus)}</span>
                  <div>
                    <strong>{h.note}</strong>
                    <small>
                      {new Date(h.createdAt).toLocaleString()} ·{" "}
                      {s.staff.find((a) => a.id === h.adminId)?.displayName ??
                        h.adminId}
                    </small>
                  </div>
                </div>
              ))}
          </details>
        </div>

        {/* Right column: the conversation lives in the chat page, not twice. */}
        <aside className="admin-order-chat-col">
          {conversation ? (
            <div className="panel order-chat-link-card">
              <span className="eyebrow">CUSTOMER CHAT</span>
              <h3>
                {unread > 0 ? `${unread} unread ${unread === 1 ? "message" : "messages"}` : "Conversation"}
              </h3>
              {lastMessage && (
                <p className="muted">
                  {lastMessage.redactedAt
                    ? "Message redacted"
                    : lastMessage.body || "Attachment"}
                </p>
              )}
              <Link
                prefetch={false}
                href={`/admin/chats/${conversation.id}`}
                className="button button-primary"
              >
                Open chat and reply ↗
              </Link>
            </div>
          ) : (
            <div className="panel admin-order-chat-panel admin-order-chat-empty">
              <span className="eyebrow">CUSTOMER CHAT</span>
              <h3>No Active Conversation</h3>
              <p>The customer hasn&apos;t opened a support chat for this order yet.</p>
            </div>
          )}
          <CustomerOrdersCard orders={otherOrders} />
          {nextOrder && (
            <Link
              prefetch={false}
              href={nextOrder.href}
              className="button button-outline next-order-link"
            >
              Next: {nextOrder.orderNumber} · {stageTitle(nextOrder.stage)} →
            </Link>
          )}
        </aside>
      </div>
    </>
  );
}
