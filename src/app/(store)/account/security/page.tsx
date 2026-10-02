import { customerPage } from "@/server/portal-page";
import { SecurityForm } from "@/components/portal-account";
export default async function Security() {
  await customerPage("/account/security");
  return <SecurityForm />;
}
