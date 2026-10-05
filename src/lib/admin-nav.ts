import { hasPermission, type Permission } from "@/lib/permissions";
import type { Role } from "@/lib/types";

export type SidebarGroupDef = {
  id: string;
  title: string;
  icon: string;
  items: {
    href: string;
    title: string;
    icon: string;
    permission?: Permission;
    /** Which live count to show next to the item (see admin-badges.ts). */
    badge?: "chats" | "payments" | "orders";
    /**
     * Rarely used pages: reached from the Settings page instead of the menu, so
     * the menu stays short. Someone without access to Settings still sees them.
     */
    inSettingsHub?: boolean;
  }[];
};

export const ADMIN_NAV_DEFINITIONS: SidebarGroupDef[] = [
  {
    id: "operations",
    title: "OPERATIONS",
    icon: "Layers",
    items: [
      { href: "/admin", title: "Overview", icon: "LayoutDashboard" },
      { href: "/admin/orders", title: "Orders", icon: "ShoppingBag", permission: "orders", badge: "orders" },
      { href: "/admin/chats", title: "Chats", icon: "MessageSquare", permission: "chats", badge: "chats" },
      { href: "/admin/payments", title: "Payments", icon: "CreditCard", permission: "payments", badge: "payments" },
    ],
  },
  {
    id: "fulfillment",
    title: "FULFILLMENT",
    icon: "Gift",
    items: [
      { href: "/admin/epic-accounts", title: "Epic Accounts", icon: "Shield", permission: "fortnite" },
      { href: "/admin/fortnite", title: "Fortnite Shop", icon: "Sparkles", permission: "fortnite" },
    ],
  },
  {
    id: "catalog",
    title: "CATALOG",
    icon: "Gamepad2",
    items: [
      { href: "/admin/catalog", title: "Game Catalog", icon: "Gamepad2", permission: "catalog" },
      { href: "/admin/pricing", title: "Pricing Engine", icon: "Tags", permission: "pricing" },
      { href: "/admin/customers", title: "Customers", icon: "Users", permission: "customers" },
    ],
  },
  {
    id: "settings",
    title: "SETTINGS",
    icon: "Sliders",
    items: [
      { href: "/admin/analytics", title: "Analytics", icon: "BarChart3", permission: "analytics", inSettingsHub: true },
      { href: "/admin/content", title: "Content & Media", icon: "Image", permission: "content" },
      { href: "/admin/settings", title: "Store Settings", icon: "Settings", permission: "settings" },
      { href: "/admin/staff", title: "Staff Team", icon: "UserCog", permission: "staff", inSettingsHub: true },
      { href: "/admin/audit", title: "Audit Logs", icon: "History", permission: "audit", inSettingsHub: true },
    ],
  },
];

type NavItem = SidebarGroupDef["items"][number];

/** The menu items one person should see in the sidebar and phone menu. */
export function visibleNavItems(group: SidebarGroupDef, role: Role): NavItem[] {
  const canOpenSettings = hasPermission(role, "settings");
  return group.items.filter(
    (item) =>
      (!item.permission || hasPermission(role, item.permission)) &&
      !(item.inSettingsHub && canOpenSettings),
  );
}

/** The pages listed on the Settings page (only those this person may open). */
export function settingsHubLinks(role: Role): { href: string; label: string }[] {
  return ADMIN_NAV_DEFINITIONS.flatMap((g) => g.items)
    .filter(
      (item) =>
        item.inSettingsHub &&
        (!item.permission || hasPermission(role, item.permission)),
    )
    .map((item) => ({ href: item.href, label: item.title }));
}
