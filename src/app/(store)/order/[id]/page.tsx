import { cookies } from "next/headers";
import { notFound, redirect } from "next/navigation";
import { readOperationalState as readState } from "@/server/repository";
import { currentCustomer } from "@/server/customer-auth";
import { tokenHash } from "@/lib/orders";
import { ClaimOrder } from "@/components/portal-claim";
export const metadata = {
  title: "Your order",
  robots: { index: false, follow: false },
};
export default async function Order({
  params,
}: {
  params: Promise<{ id: string }>;
}) {
  const { id } = await params,
    s = await readState(),
    p = await currentCustomer(),
    o = s.orders.find((o) => o.id === id),
    token = (await cookies()).get(`yl-order-${id}`)?.value;
  if (!o) notFound();
  if (o.customerId) {
    if (p?.id === o.customerId) redirect(`/account/orders/${id}`);
    redirect(
      `/account/login?next=${encodeURIComponent(`/account/orders/${id}`)}`,
    );
  }
  if (!token || tokenHash(token) !== o.accessTokenHash) notFound();
  if (!p)
    redirect(
      `/account/login?next=${encodeURIComponent(`/account/orders/${id}/payment`)}`,
    );
  return <ClaimOrder next={`/account/orders/${id}/payment`} />;
}
