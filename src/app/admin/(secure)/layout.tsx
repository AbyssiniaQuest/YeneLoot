import { AdminResponsiveTables } from "@/components/admin-responsive-tables";
import { PortalNotifications } from "@/components/portal-notifications";
import { AdminMobileNavigation } from "@/components/mobile-navigation";
import Link from "next/link";
import { redirect } from "next/navigation";
import { ArrowUpRight } from "lucide-react";
import { currentAdmin } from "@/server/auth";
import { isDemo, readOperationalState } from "@/server/repository";
import { adminBadges } from "@/lib/admin-badges";
import { hasPermission } from "@/lib/permissions";
import { Brand } from "@/components/store";
import { Logout } from "@/components/admin-forms";
import { AdminSidebarNav } from "@/components/admin-sidebar-nav";
import { ADMIN_NAV_DEFINITIONS } from "@/lib/admin-nav";

const allNavItems = ADMIN_NAV_DEFINITIONS.flatMap((g) => g.items);

export const dynamic = "force-dynamic";
export const metadata = {
  title: "Admin",
  robots: { index: false, follow: false },
};
export default async function AdminLayout({
  children,
}: {
  children: React.ReactNode;
}) {
  const admin = await currentAdmin();
  if (!admin) redirect("/admin/login");
  const badges = adminBadges(await readOperationalState(), admin.id);
  return (
    <div className="admin-shell">
      <aside className="admin-sidebar">
        <Brand />
        <AdminSidebarNav adminId={admin.id} userRole={admin.role} badges={badges} />
        <div className="admin-profile">
          <strong>{admin.displayName}</strong>
          <small>{admin.role.replaceAll("_", " ")}</small>
          <Logout />
        </div>
      </aside>
      <div className="admin-body">
        <header className="admin-topbar">
          {hasPermission(admin.role, "chats") && <PortalNotifications staff />}
          <AdminMobileNavigation
            groups={ADMIN_NAV_DEFINITIONS}
            userRole={admin.role}
            badges={badges}
            links={allNavItems
              .filter(
                (item) =>
                  !item.permission || hasPermission(admin.role, item.permission),
              )
              .map((item) => ({ href: item.href, label: item.title }))}
          />
          <span>
            {isDemo()
              ? "DEVELOPMENT WORKSPACE · SAMPLE DATA"
              : "STORE OPERATIONS"}
          </span>
          <Link href="/" target="_blank">
            View storefront <ArrowUpRight size={15} />
          </Link>
        </header>
        <main id="main" className="admin-main">
          <AdminResponsiveTables />
          {children}
        </main>
      </div>
    </div>
  );
}
