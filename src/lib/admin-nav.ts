import type { Permission } from "@/lib/permissions";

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
    title: "SETTINGS & TEAM",
    icon: "Sliders",
    items: [
      { href: "/admin/analytics", title: "Analytics", icon: "BarChart3", permission: "analytics" },
      { href: "/admin/content", title: "Content & Media", icon: "Image", permission: "content" },
      { href: "/admin/settings", title: "Store Settings", icon: "Settings", permission: "settings" },
      { href: "/admin/staff", title: "Staff Team", icon: "UserCog", permission: "staff" },
      { href: "/admin/audit", title: "Audit Logs", icon: "History", permission: "audit" },
    ],
  },
];
