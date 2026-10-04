import { cookies } from "next/headers";
import { redirect } from "next/navigation";
import { currentCustomer, safeNext } from "@/server/customer-auth";
import { isDemo } from "@/server/repository";
import { readStorefrontState as readState } from "@/server/catalog";
import { AccountAuth } from "@/components/account-auth";
const NOTICES: Record<string, { tone: "error" | "info"; text: string }> = {
  verified: {
    tone: "info",
    text: "Your email is verified. Sign in to continue.",
  },
  "link-expired": {
    tone: "error",
    text: "That link has expired or was already used. Sign in to request a new verification email, or use Forgot password.",
  },
  "signin-failed": {
    tone: "error",
    text: "Sign-in could not be completed. Please try again.",
  },
  "account-exists": {
    tone: "error",
    text: "An account with that email already exists. Sign in with your email and password instead.",
  },
  "email-unverified": {
    tone: "error",
    text: "Your email address is not verified yet. Check your inbox for the verification link, then try again.",
  },
};
export default async function Login({
  searchParams,
}: {
  searchParams: Promise<{ next?: string; error?: string; notice?: string }>;
}) {
  const query = await searchParams,
    next = safeNext(query.next);
  if (await currentCustomer()) redirect(next);
  const s = await readState();
  const notice =
    NOTICES[query.notice ?? ""] ??
    (query.error ? NOTICES["signin-failed"] : undefined);
  // A guest order made on this browser is waiting to be saved: this is the
  // first-purchase redirect from checkout. Anyone else (a payment or chat
  // link, a returning customer on a new device) gets the sign-in tab.
  const jar = await cookies(),
    orderId = /^\/account\/orders\/([^/?#]+)/.exec(next)?.[1],
    orderReserved = !!orderId && !!jar.get(`yl-order-${orderId}`),
    returning = !!jar.get("yl-returning");
  return (
    <>
      {notice && (
        <p
          className={notice.tone === "error" ? "error-notice" : "notice"}
          role={notice.tone === "error" ? "alert" : "status"}
        >
          {notice.text}
        </p>
      )}
      <AccountAuth
        next={next}
        google={!isDemo() && s.settings.customerGoogleEnabled}
        emailRequired={s.settings.customerEmailRequired}
        defaultMode={orderReserved && !returning ? "signup" : "login"}
        orderReserved={orderReserved}
      />
    </>
  );
}
