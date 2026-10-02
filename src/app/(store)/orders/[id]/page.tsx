import { redirect } from "next/navigation";

export default async function OrdersRedirect({
  params,
}: {
  params: Promise<{ id: string }>;
}) {
  const { id } = await params;
  redirect(`/account/orders/${id}`);
}
