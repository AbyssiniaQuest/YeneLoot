import { redirect } from "next/navigation";
import { currentCustomer, safeNext } from "@/server/customer-auth";
import { isDemo } from "@/server/repository";
import { readStorefrontState as readState } from "@/server/catalog";
import { AccountAuth } from "@/components/portal-account";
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
      />
    </>
  );
}
