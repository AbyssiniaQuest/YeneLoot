import { cookies } from "next/headers";
import { customerPage } from "@/server/portal-page";
import { SecuritySettings, type RecoveryState } from "@/components/portal-account";
import {
  accountEmailStatus,
  hasRecoveryGrant,
} from "@/server/customer-auth";
export default async function Security({
  searchParams,
}: {
  searchParams: Promise<{ recovery?: string; email?: string }>;
}) {
  const query = await searchParams,
    customer = await customerPage("/account/security");
  await cookies();
  const granted = await hasRecoveryGrant(customer);
  // ?recovery=1 comes from the reset email. The grant itself (a signed,
  // 30-minute cookie) decides whether the old password can be skipped.
  const recovery: RecoveryState = granted
    ? "active"
    : query.recovery === "1"
      ? "expired"
      : "none";
  const status = await accountEmailStatus(customer);
  return (
    <SecuritySettings
      recovery={recovery}
      email={status.email}
      pendingEmail={status.pending}
      emailJustVerified={query.email === "verified"}
    />
  );
}
