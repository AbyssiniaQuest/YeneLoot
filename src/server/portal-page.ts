import "server-only";
import { redirect } from "next/navigation";
import { currentCustomer } from "./customer-auth";
export async function customerPage(next = "/account") {
  const customer = await currentCustomer();
  if (!customer) redirect(`/account/login?next=${encodeURIComponent(next)}`);
  return customer;
}
