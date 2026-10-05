import Link from "next/link";
import { currentCustomer } from "@/server/customer-auth";
import { CustomerLogout } from "@/components/portal-account";
import { SessionHintSync } from "@/components/account-link";
import { PortalNotifications } from "@/components/portal-notifications";
export const metadata = {
  title: "Your account",
  robots: { index: false, follow: false },
};
export default async function AccountLayout({
  children,
}: {
  children: React.ReactNode;
}) {
  const customer = await currentCustomer();
  return (
    <div className="portal-shell">
      <SessionHintSync signedIn={Boolean(customer)} />
      {customer && (
        <>
          <header className="portal-heading">
            <div>
              <span className="eyebrow">YOUR YENELOOT</span>
              <h1>Hello, {customer.displayName || customer.username}.</h1>
            </div>
            <div className="portal-actions">
              <PortalNotifications />
              <CustomerLogout />
            </div>
          </header>
          <nav className="portal-nav" aria-label="Your account">
            {[
              ["/account", "Overview"],
              ["/account/orders", "Orders"],
              ["/account/chats", "Chats"],
              ["/account/profile", "Profile"],
              ["/account/security", "Security"],
              ["/account/support", "Support"],
            ].map(([href, title]) => (
              <Link prefetch={false} key={href} href={href}>
                {title}
              </Link>
            ))}
          </nav>
        </>
      )}
      {children}
    </div>
  );
}
