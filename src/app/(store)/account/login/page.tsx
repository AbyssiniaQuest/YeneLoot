import { redirect } from "next/navigation";
import { currentCustomer, safeNext } from "@/server/customer-auth";
import { isDemo } from "@/server/repository";
import { readStorefrontState as readState } from "@/server/catalog";
import { AccountAuth } from "@/components/portal-account";
export default async function Login({
  searchParams,
}: {
  searchParams: Promise<{ next?: string; error?: string }>;
}) {
  const query = await searchParams,
    next = safeNext(query.next);
  if (await currentCustomer()) redirect(next);
  const s = await readState();
  return (
    <>
      {query.error && (
        <p className="error-notice">
          Sign-in could not be completed. Please try again.
        </p>
      )}
      <AccountAuth
        next={next}
        google={!isDemo() && s.settings.customerGoogleEnabled}
        emailRequired={s.settings.customerEmailRequired}
      />
    </>
  );
}
