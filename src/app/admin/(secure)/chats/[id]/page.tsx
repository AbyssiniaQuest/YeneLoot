import Link from "next/link";
import { notFound } from "next/navigation";
import { ArrowLeft } from "lucide-react";
import { requireAdmin } from "@/server/auth";
import { readOperationalState as readState } from "@/server/repository";
import { conversationView } from "@/server/portal-view";
import { availabilityApproved } from "@/lib/manual-workflow";
import { activeFriendship, orderRequirements } from "@/lib/epic-workflow";
import { PortalChat } from "@/components/portal-chat";
import { ConversationTools } from "@/components/portal-admin";
import { CopyButton } from "@/components/copyable-value";
import { etb, label } from "@/lib/utils";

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

  return (
    <>
      <div className="admin-chat-header-bar">
        <Link prefetch={false} href="/admin/chats" className="breadcrumb">
          <ArrowLeft size={16} /> Back to Customer Chats
        </Link>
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

                {order.epicUsername && (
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
                  <span
                    className={`status-badge ${
                      order.paymentStatus === "VERIFIED"
                        ? "status-badge-green"
                        : order.paymentStatus === "REJECTED"
                          ? "status-badge-red"
                          : "status-badge-yellow"
                    }`}
                  >
                    {label(order.paymentStatus)}
                  </span>
                </div>

                <div className="chat-fact-row">
                  <span className="muted">Fulfillment:</span>
                  <span className="status-badge status-badge-gray">
                    {label(order.fulfillmentStatus)}
                  </span>
                </div>
              </div>
            </section>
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
