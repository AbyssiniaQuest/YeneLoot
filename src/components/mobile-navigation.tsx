"use client";
import { useState } from "react";
import Link from "next/link";
import { usePathname } from "next/navigation";
import {
  Home,
  Gamepad2,
  Gift,
  ShoppingBag,
  Menu,
  LayoutDashboard,
  ClipboardList,
  Settings,
  Layers,
  Sliders,
  CreditCard,
  MessageSquare,
  UserCheck,
  Shield,
  Sparkles,
  Tags,
  Users,
  BarChart3,
  Image,
  UserCog,
  History,
} from "lucide-react";
import type { SidebarGroupDef } from "@/lib/admin-nav";
import { hasPermission } from "@/lib/permissions";
import type { Role } from "@/lib/types";
import type { AdminBadges } from "@/lib/admin-badges";

const ADMIN_ICONS: Record<
  string,
  React.ComponentType<{ size?: number; className?: string }>
> = {
  Layers,
  Gift,
  Gamepad2,
  Sliders,
  LayoutDashboard,
  ShoppingBag,
  CreditCard,
  MessageSquare,
  UserCheck,
  Shield,
  Sparkles,
  Tags,
  Users,
  BarChart3,
  Image,
  Settings,
  UserCog,
  History,
};
import {
  Dialog,
  DialogContent,
  DialogTitle,
  DialogDescription,
  DialogTrigger,
} from "./ui/dialog";
import { useCart } from "./cart";
import { Logout } from "./admin-forms";
const active = (path: string, href: string) =>
  href === "/" || href === "/admin" ? path === href : path.startsWith(href);
export function MobileStoreNavigation({
  providers = [],
}: {
  providers?: { id: string; name: string; groupName?: string }[];
}) {
  const path = usePathname(),
    [open, setOpen] = useState(false),
    cart = useCart();
  return (
    <nav className="mobile-bottom-nav" aria-label="Mobile store navigation">
      {[
        { href: "/", name: "Home", Icon: Home },
        { href: "/games", name: "Games", Icon: Gamepad2 },
        { href: "/fortnite", name: "Shop", Icon: Gift },
        { href: "/cart", name: "Cart", Icon: ShoppingBag },
      ].map(({ href, name, Icon }) => (
        <Link
          key={href}
          href={href}
          prefetch
          aria-current={active(path, href) ? "page" : undefined}
        >
          <span>
            <Icon size={21} />
            {name === "Cart" && cart.lines.length > 0 && (
              <b key={cart.lines.length} className="badge-pop">
                {cart.lines.length}
              </b>
            )}
          </span>
          <small>{name}</small>
        </Link>
      ))}
      <Dialog open={open} onOpenChange={setOpen}>
        <DialogTrigger asChild>
          <button type="button" aria-label="More">
            <span>
              <Menu size={21} />
            </span>
            <small>More</small>
          </button>
        </DialogTrigger>
        <DialogContent className="navigation-sheet">
          <DialogTitle>More from YeneLoot</DialogTitle>
          <DialogDescription>
            Support, policies and customer proof.
          </DialogDescription>
          <div className="navigation-links">
            {providers.map((p) => (
              <Link
                key={p.id}
                href={`/games?platform=${encodeURIComponent(p.id)}`}
                onClick={() => setOpen(false)}
              >
                {p.groupName || "PC"} · {p.name}
                <span>→</span>
              </Link>
            ))}
            {[
              ["/account", "My account & orders"],
              ["/account/chats", "My conversations"],
              ["/account/support", "Customer support"],
              ["/proof", "Customer proof"],
              ["/contact", "Contact us"],
              ["/legal/terms", "Terms of service"],
              ["/legal/refund", "Refund policy"],
              ["/legal/gifting", "Gifting policy"],
              ["/legal/privacy", "Privacy policy"],
            ].map(([href, label]) => (
              <Link key={href} href={href} onClick={() => setOpen(false)}>
                {label}
                <span>→</span>
              </Link>
            ))}
          </div>
        </DialogContent>
      </Dialog>
    </nav>
  );
}
export function AdminMobileNavigation({
  links,
  groups,
  userRole,
  badges,
}: {
  links: { href: string; label: string }[];
  groups?: SidebarGroupDef[];
  userRole?: Role;
  badges?: AdminBadges;
}) {
  const [open, setOpen] = useState(false),
    path = usePathname();
  const CORE = ["/admin", "/admin/orders", "/admin/chats"];
  const core = CORE.map((href) => links.find((l) => l.href === href)).filter(
    (l): l is { href: string; label: string } => !!l,
  );
  const coreBadge = (href: string) =>
    href === "/admin/chats"
      ? badges?.chats
      : href === "/admin/orders"
        ? badges?.orders
        : 0;
  return (
    <>
      <Dialog open={open} onOpenChange={setOpen}>
        <DialogTrigger asChild>
          <button className="admin-menu-toggle" aria-label="Open admin menu">
            <Menu size={22} />
            <span>Menu</span>
          </button>
        </DialogTrigger>
        <DialogContent className="navigation-sheet admin-navigation-sheet">
          <DialogTitle>Admin Workspace</DialogTitle>
          <DialogDescription>
            Everything you need to run the store.
          </DialogDescription>
          {groups && userRole ? (
            <div className="admin-mobile-nav-groups">
              {groups.map((group) => {
                const visible = group.items.filter(
                  (item) =>
                    !item.permission || hasPermission(userRole, item.permission),
                );
                if (!visible.length) return null;
                const GroupIcon = ADMIN_ICONS[group.icon] || Layers;
                return (
                  <div key={group.id} className="admin-mobile-nav-group">
                    <div className="admin-mobile-nav-group-header">
                      <GroupIcon size={14} />
                      <span>{group.title}</span>
                    </div>
                    <div className="admin-mobile-nav-group-items">
                      {visible.map((item) => {
                        const ItemIcon =
                          ADMIN_ICONS[item.icon] || LayoutDashboard;
                        const isCurrent = active(path, item.href);
                        return (
                          <Link
                            key={item.href}
                            href={item.href}
                            className={`admin-mobile-nav-link ${isCurrent ? "active" : ""}`}
                            aria-current={isCurrent ? "page" : undefined}
                            onClick={() => setOpen(false)}
                          >
                            <span className="admin-mobile-link-lead">
                              <ItemIcon size={18} />
                              <span>{item.title}</span>
                              {item.badge && badges?.[item.badge] ? (
                                <b className="admin-nav-badge">
                                  {badges[item.badge] > 99 ? "99+" : badges[item.badge]}
                                </b>
                              ) : null}
                            </span>
                            <span className="admin-mobile-link-arrow">→</span>
                          </Link>
                        );
                      })}
                    </div>
                  </div>
                );
              })}
            </div>
          ) : (
            <div className="navigation-links">
              {links.map((l) => (
                <Link
                  key={l.href}
                  href={l.href}
                  aria-current={active(path, l.href) ? "page" : undefined}
                  onClick={() => setOpen(false)}
                >
                  {l.label}
                  <span>→</span>
                </Link>
              ))}
            </div>
          )}
          <Logout />
        </DialogContent>
      </Dialog>
      <nav className="admin-bottom-nav" aria-label="Mobile admin navigation">
        {core.map((l) => {
          const Icon =
            l.href === "/admin"
              ? LayoutDashboard
              : l.href === "/admin/orders"
                ? ClipboardList
                : MessageSquare;
          return (
            <Link
              key={l.href}
              href={l.href}
              prefetch
              aria-current={active(path, l.href) ? "page" : undefined}
            >
              <span>
                <Icon size={21} />
                {coreBadge(l.href) ? (
                  <b className="admin-nav-badge admin-nav-badge-dot">
                    {(coreBadge(l.href) ?? 0) > 99 ? "99+" : coreBadge(l.href)}
                  </b>
                ) : null}
              </span>
              <small>{l.href === "/admin" ? "Today" : l.label}</small>
            </Link>
          );
        })}
        <button
          type="button"
          onClick={() => setOpen(true)}
          aria-label="More admin tools"
        >
          <span>
            <Settings size={21} />
          </span>
          <small>More</small>
        </button>
      </nav>
    </>
  );
}
