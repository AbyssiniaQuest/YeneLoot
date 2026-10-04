import type { Role } from "./types";
export type Permission =
  | "catalog"
  | "pricing"
  | "orders"
  | "fortnite"
  | "bots"
  | "content"
  | "settings"
  | "staff"
  | "analytics"
  | "audit"
  | PortalPermission;
export type PortalPermission =
  "customers" | "chats" | "payments" | "deliveries" | "support";
const permissions: Record<Role, Permission[]> = {
  SUPER_ADMIN: [
    "customers",
    "chats",
    "payments",
    "deliveries",
    "support",
    "catalog",
    "pricing",
    "orders",
    "fortnite",
    // Epic bot accounts hold gift-sending credentials: super admins only.
    "bots",
    "content",
    "settings",
    "staff",
    "analytics",
    "audit",
  ],
  ADMIN: [
    "customers",
    "chats",
    "payments",
    "deliveries",
    "support",
    "catalog",
    "pricing",
    "orders",
    "fortnite",
    "content",
    "settings",
    "analytics",
    "audit",
  ],
  CATALOG_MANAGER: ["catalog", "pricing", "fortnite"],
  ORDER_MANAGER: [
    "orders",
    "analytics",
    "customers",
    "chats",
    "payments",
    "deliveries",
    "support",
  ],
  CONTENT_MANAGER: ["content"],
};
export const hasPermission = (role: Role, permission: Permission) =>
  permissions[role]?.includes(permission) ?? false;
export function assertPermission(role: Role, permission: Permission) {
  if (!hasPermission(role, permission))
    throw new Error("Forbidden: you do not have permission for this action.");
}
