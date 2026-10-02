import { notFound } from "next/navigation";
import { customerPage } from "@/server/portal-page";
import { readOperationalState as readState, isDemo } from "@/server/repository";
import { paymentView } from "@/server/portal-view";
import { PortalPayment } from "@/components/portal-payment";
export default async function Payment({
  params,
}: {
  params: Promise<{ id: string }>;
}) {
  const { id } = await params,
    p = await customerPage(`/account/orders/${id}/payment`),
    s = await readState(),
    o = s.orders.find((o) => o.id === id && o.customerId === p.id);
  if (!o) notFound();
  return <PortalPayment initial={paymentView(s, o)} demo={isDemo()} />;
}
