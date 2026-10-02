import { cookies } from "next/headers";
import { notFound, redirect } from "next/navigation";
import { readOperationalState as readState } from "@/server/repository";
import { currentCustomer } from "@/server/customer-auth";
import { tokenHash } from "@/lib/orders";
import { requestOrders } from "@/lib/cart-workflow";
import { ClaimOrder } from "@/components/portal-claim";
export const metadata = {
  title: "Your cart order",
  robots: { index: false, follow: false },
};
export default async function Request({
  params,
}: {
  params: Promise<{ id: string }>;
}) {
  const { id } = await params,
    s = await readState(),
    p = await currentCustomer(),
    r = s.purchaseRequests.find((r) => r.id === id),
    token = (await cookies()).get(`yl-request-${id}`)?.value,
    orders = requestOrders(s, id);
  if (!r || !orders.length) notFound();
  const next = `/account/orders/${orders[0].id}/payment`;
  if (p && orders.every((o) => o.customerId === p.id)) redirect(next);
  if (!token || tokenHash(token) !== r.accessTokenHash) notFound();
  if (!p) redirect(`/account/login?next=${encodeURIComponent(next)}`);
  return <ClaimOrder next={next} />;
}
