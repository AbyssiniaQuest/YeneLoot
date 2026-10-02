import Link from "next/link";
import { notFound } from "next/navigation";
import { requireAdmin } from "@/server/auth";
import { readOperationalState as readState } from "@/server/repository";
import { requestOrders } from "@/lib/cart-workflow";
import { approvalFor } from "@/lib/manual-workflow";
import { CopyableValue } from "@/components/copyable-value";
import { ApprovalActions } from "@/components/workflow-actions";
import { etb, label } from "@/lib/utils";
export default async function RequestAdmin({
  params,
}: {
  params: Promise<{ id: string }>;
}) {
  await requireAdmin("orders");
  const { id } = await params,
    s = await readState(),
    r = s.purchaseRequests.find((r) => r.id === id);
  if (!r) notFound();
  const orders = requestOrders(s, id);
  return (
    <>
      <Link prefetch={false} className="breadcrumb" href="/admin">
        ← Daily queue
      </Link>
      <div className="admin-heading">
        <div>
          <span className="eyebrow">GROUPED CUSTOMER REQUEST</span>
          <h1>{r.requestNumber}</h1>
          <p>
            {orders.length} items · {etb(r.totalEtbSnapshot)} requested
          </p>
        </div>
      </div>
      <section className="panel">
        <CopyableValue
          value={orders[0]?.epicUsername ?? ""}
          label="Customer Epic username"
          epic
        />
        <CopyableValue
          value={orders[0]?.supportTelegramUsernameSnapshot ?? ""}
          label="Assigned Telegram support"
        />
      </section>
      <div className="request-admin-items">
        {orders.map((o) => (
          <section className="panel" key={o.id}>
            <div className="section-heading">
              <div>
                <span className="status-badge">{label(o.status)}</span>
                <h2>{o.productTitleSnapshot}</h2>
                <p>
                  {o.orderNumber} · {etb(o.etbTotal)}
                </p>
              </div>
              <Link prefetch={false}
                className="button button-outline"
                href={`/admin/orders/${o.id}`}
              >
                Open item →
              </Link>
            </div>
            {!["COMPLETED", "CANCELLED", "REFUNDED"].includes(o.status) && (
              <ApprovalActions
                orderId={o.id}
                approved={approvalFor(s, o)?.status === "APPROVED"}
                paid={o.paymentStatus === "VERIFIED"}
              />
            )}
          </section>
        ))}
      </div>
    </>
  );
}
