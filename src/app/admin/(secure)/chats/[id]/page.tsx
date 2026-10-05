import Link from "next/link";
import { notFound } from "next/navigation";
import { ArrowLeft } from "lucide-react";
import { requireAdmin } from "@/server/auth";
import { readOperationalState as readState } from "@/server/repository";
import { conversationView } from "@/server/portal-view";
import { availabilityApproved } from "@/lib/manual-workflow";
import {
  activeFriendship,
  orderRequirements,
  suggestSellerEpicAccount,
} from "@/lib/epic-workflow";
import { PortalChat } from "@/components/portal-chat";
import { ConversationTools, PaymentQuickReview } from "@/components/portal-admin";
import { OrderQuickActions, AssignBotButton } from "@/components/order-quick-actions";
import { orderQueue } from "@/lib/manual-workflow";
import { orderNextStep } from "@/lib/order-stage";
import { paymentTone } from "@/lib/order-badges";
import { hasPermission } from "@/lib/permissions";
import { CopyButton } from "@/components/copyable-value";
import { etb, label } from "@/lib/utils";
import {
  customerOpenOrders,
  nextOrderNeedingAction,
  stageTitle,
} from "@/lib/today";
import { CustomerOrdersCard } from "@/components/customer-orders-card";

export default async function Chat({
  params,
}: {
  params: Promise<{ id: string }>;
}) {
  const admin = await requireAdmin("chats"),
    { id } = await params,
    s = await readState(),
    c = s.conversations.find((c) => c.id === id);
  if (!c) notFound();
  const order = c.orderId
    ? s.orders.find((candidate) => candidate.id === c.orderId)
    : null;
  const deliveryBlockReason = !order
    ? null
    : c.assignedStaffId && c.assignedStaffId !== admin.id
      ? "This conversation belongs to another staff member. Take it over before delivery."
      : order.paymentStatus !== "VERIFIED"
        ? "Verify the customer's payment before sending delivery."
        : !availabilityApproved(s, order)
          ? "Approve product availability before sending delivery."
          : orderRequirements(s, order).requireFriendRequest &&
              activeFriendship(s, order)?.status !== "VERIFIED"
            ? "Verify the assigned Epic friendship before sending delivery."
            : null;

  // Everything needed to act on the order without leaving the chat.
  const open = Boolean(
      order && !["COMPLETED", "CANCELLED", "REFUNDED"].includes(order.status),
    ),
    openPayment = order
      ? s.paymentVerifications
          .filter(
            (v) =>
              (v.orderId === order.id || v.orderIds?.includes(order.id)) &&
              !["VERIFIED", "REJECTED"].includes(v.status),
          )
          .sort((a, b) => b.createdAt.localeCompare(a.createdAt))[0]
      : undefined,
    canReviewPayments = hasPermission(admin.role, "payments"),
    queue = order ? orderQueue(s, order) : null,
    nextStep = order ? orderNextStep(s, order) : "",
    suggestedBot =
      order && queue === "assignment"
        ? suggestSellerEpicAccount(s, order, new Date(), order.orderType)
        : null,
    botName = order
      ? s.sellerAccounts.find((a) => a.id === order.sellerAccountId)?.displayName
      : undefined;

  // The newest picture the customer sent (a payment receipt), shown beside the
  // approve / reject icons so the decision can be made without scrolling.
  const receipt = s.chatAttachments
      .filter((a) => {
        const m = s.chatMessages.find((msg) => msg.id === a.messageId);
        return (
          a.conversationId === id &&
          a.mimeType.startsWith("image/") &&
          m?.senderType === "CUSTOMER" &&
          !m.redactedAt
        );
      })
      .sort((a, b) => b.createdAt.localeCompare(a.createdAt))[0],
    nextOrder = nextOrderNeedingAction(s, order?.id),
    otherOrders = order ? customerOpenOrders(s, order) : [];

  return (
    <>
      <div className="admin-chat-header-bar">
        <Link prefetch={false} href="/admin/chats" className="breadcrumb">
          <ArrowLeft size={16} /> Back to Customer Chats
        </Link>
        {nextOrder ? (
          <Link
            prefetch={false}
            href={nextOrder.href}
            className="button button-outline button-sm next-order-link"
          >
            Next: {nextOrder.orderNumber} · {stageTitle(nextOrder.stage)} →
          </Link>
        ) : (
          <span className="muted next-order-link">Nothing else needs action</span>
        )}
      </div>

      <div className="portal-workspace">
        <PortalChat
          initial={conversationView(s, c, {
            kind: "ADMIN",
            id: admin.id,
            role: admin.role,
          })}
        />

        <aside className="chat-aside-panel">
          {order && (
            <section className="panel chat-order-summary">
              <div className="chat-order-summary-header">
                <div>
                  <span className="eyebrow">ORDER CONTEXT</span>
                  <h4>{order.productTitleSnapshot}</h4>
                </div>
                <strong className="order-price">{etb(order.etbTotal)}</strong>
              </div>

              <div className="chat-order-facts">
                <div className="chat-fact-row">
                  <span className="muted">Order Number:</span>
                  <Link
                    prefetch={false}
                    href={`/admin/orders/${order.id}`}
                    className="order-link-pill"
                  >
                    #{order.orderNumber} ↗
                  </Link>
                </div>

                {order.epicUsername && !(open) && (
                  <div className="chat-fact-row">
                    <span className="muted">Epic Username:</span>
                    <div className="epic-copy-inline">
                      <strong>{order.epicUsername}</strong>
                      <CopyButton value={order.epicUsername} label="Copy ID" />
                    </div>
                  </div>
                )}

                <div className="chat-fact-row">
                  <span className="muted">Payment:</span>
                  <div className="payment-quick payment-quick-wrap">
                    {receipt && (
                      <a
                        className="payment-receipt-thumb"
                        href={`/api/conversations/${id}/attachments/${receipt.id}?staff=1`}
                        target="_blank"
                        rel="noopener noreferrer"
                        title="Open the receipt the customer sent"
                      >
                        {/* eslint-disable-next-line @next/next/no-img-element */}
                        <img
                          src={`/api/conversations/${id}/attachments/${receipt.id}?staff=1`}
                          alt="Receipt sent by the customer"
                          loading="lazy"
                        />
                      </a>
                    )}
                    <span
                      className={`status-badge status-badge-${paymentTone(order.paymentStatus)}`}
                    >
                      {label(order.paymentStatus)}
                    </span>
                    {openPayment && canReviewPayments && (
                      <PaymentQuickReview
                        verificationId={openPayment.id}
                        status={openPayment.status}
                        reference={openPayment.transactionReference}
                        amount={openPayment.expectedAmountEtb}
                        sender={openPayment.senderName ?? null}
                      />
                    )}
                  </div>
                </div>

                <div className="chat-fact-row">
                  <span className="muted">Fulfillment:</span>
                  <span className="status-badge status-badge-gray">
                    {label(order.fulfillmentStatus)}
                  </span>
                </div>
              </div>
              {open && <p className="chat-next-step">{nextStep}</p>}
            </section>
          )}

          <CustomerOrdersCard orders={otherOrders} />

          {order && open && order.epicUsername && (
            <OrderQuickActions
              orderId={order.id}
              epicUsername={order.epicUsername}
              botName={botName}
              canComplete={queue === "ready"}
              needsConfirmation={Boolean(order.customerId)}
            />
          )}

          {order && suggestedBot && (
            <AssignBotButton
              orderId={order.id}
              sellerAccountId={suggestedBot.id}
              botName={suggestedBot.displayName}
            />
          )}

          <ConversationTools
            images={s.chatAttachments
              .filter(
                (a) =>
                  a.conversationId === id &&
                  s.chatMessages.some(
                    (m) =>
                      m.id === a.messageId &&
                      m.senderType === "ADMIN" &&
                      !m.redactedAt,
                  ),
              )
              .map((a) => ({ id: a.id, name: a.originalFilename }))}
            conversationId={id}
            orderId={c.orderId}
            assignedStaffId={c.assignedStaffId}
            assignedStaffName={
              s.staff.find((person) => person.id === c.assignedStaffId)
                ?.displayName ?? null
            }
            currentStaffId={admin.id}
            canTakeOver={admin.role === "ADMIN" || admin.role === "SUPER_ADMIN"}
            deliveryBlockReason={deliveryBlockReason}
          />
        </aside>
      </div>
    </>
  );
}
