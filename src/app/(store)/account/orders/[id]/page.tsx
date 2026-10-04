import Link from "next/link";
import { CustomerFriendship } from "@/components/friendship-flow";
import { redirect } from "next/navigation";
import { customerPage } from "@/server/portal-page";
import { readOperationalState as readState } from "@/server/repository";
import { conversationView } from "@/server/portal-view";
import { PortalChat } from "@/components/portal-chat";
import { etb, label } from "@/lib/utils";
import { giftOrderNotice } from "@/lib/gift-delivery";
export default async function Order({
  params,
}: {
  params: Promise<{ id: string }>;
}) {
  const { id } = await params,
    customer = await customerPage(`/account/orders/${id}`),
    s = await readState(),
    order = s.orders.find((o) => o.id === id && o.customerId === customer.id),
    c = s.conversations.find(
      (c) => c.orderId === id && c.customerId === customer.id,
    );
  if (!order || !c) redirect("/account/orders?notice=order-not-found");
  const identities = s.gamingIdentities.filter((i) => i.orderId === id),
    deliveryNotice = giftOrderNotice(s, order);
  const activeFriendships = s.friendshipRequests.filter(
    (f) =>
      f.orderId === id &&
      f.sellerEpicAccountId === order.sellerAccountId &&
      f.status !== "REPLACED",
  );

  return (
    <div className="portal-order">
      {deliveryNotice && (
        <div
          className={`gift-delivery-notice ${deliveryNotice.level}`}
          role="status"
          data-testid="gift-delivery-notice"
        >
          <span>{deliveryNotice.message}</span>
        </div>
      )}
      {activeFriendships.slice(-1).map((f) => (
        <CustomerFriendship
          key={f.id}
          orderId={id}
          record={f}
          waitHours={s.settings.friendshipWaitHours}
          timezone={s.settings.timezone}
          initialNow={new Date().toISOString()}
          instructions={s.settings.friendInstructions}
          confirmationText={s.settings.friendRequestConfirmationText}
          waitingText={s.settings.friendWaitingMessage}
          closed={["COMPLETED", "CANCELLED", "FAILED", "REFUNDED"].includes(
            order.status,
          )}
        />
      ))}

      <PortalChat
        initial={conversationView(s, c, { kind: "CUSTOMER", id: customer.id })}
      />

      <details className="panel">
        <summary>Order details & timeline ({order.orderNumber})</summary>
        <div className="form-stack mt-3">
          <div className="portal-actions">
            <strong>{etb(order.etbTotal)}</strong>
            <span>Status: {label(order.status)}</span>
            <span>Payment: {label(order.paymentStatus)}</span>
          </div>
          {order.epicUsername && (
            <p>
              Epic account: <strong>{order.epicUsername}</strong>
            </p>
          )}
          {identities.map((i) => (
            <p key={i.id}>
              {i.platformNameSnapshot}: <strong>{i.username}</strong>
            </p>
          ))}
          {order.paymentStatus !== "VERIFIED" &&
            !["CANCELLED", "FAILED", "REFUNDED", "COMPLETED"].includes(
              order.status,
            ) && (
              <div>
                <Link
                  prefetch={false}
                  className="button button-primary"
                  href={`/account/orders/${id}/payment`}
                >
                  View payment instructions
                </Link>
              </div>
            )}
          <div className="portal-timeline">
            {s.orderHistory
              .filter((h) => h.orderId === id)
              .map((h) => (
                <div className="portal-row" key={h.id}>
                  <strong>{label(h.newStatus)}</strong>
                  <time>{new Date(h.createdAt).toLocaleString()}</time>
                </div>
              ))}
          </div>
        </div>
      </details>
    </div>
  );
}
