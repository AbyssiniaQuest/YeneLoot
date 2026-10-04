"use client";

import { useSyncExternalStore, useCallback } from "react";
import Link from "next/link";
import { usePathname } from "next/navigation";
import {
  ChevronDown,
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
} from "lucide-react";
import { hasPermission } from "@/lib/permissions";
import type { Role } from "@/lib/types";
import type { AdminBadges } from "@/lib/admin-badges";
import {
  ADMIN_NAV_DEFINITIONS,
  type SidebarGroupDef,
} from "@/lib/admin-nav";

export { ADMIN_NAV_DEFINITIONS, type SidebarGroupDef };

const ICONS: Record<string, React.ComponentType<{ size?: number; className?: string }>> = {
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

export function AdminSidebarNav({
  adminId,
  userRole,
  badges,
}: {
  adminId: string;
  userRole: Role;
  badges?: AdminBadges;
}) {
  const pathname = usePathname();
  const storageKey = `yeneloot_admin_nav_open_${adminId}`;

  // Helper to find which category contains the current route
  const getCategoryForPath = useCallback((path: string): string => {
    for (const group of ADMIN_NAV_DEFINITIONS) {
      for (const item of group.items) {
        if (item.href === "/admin") {
          if (path === "/admin") return group.id;
        } else if (path.startsWith(item.href)) {
          return group.id;
        }
      }
    }
    return "operations";
  }, []);

  const defaultCategory = getCategoryForPath(pathname);

  const subscribe = useCallback(
    (callback: () => void) => {
      if (typeof window === "undefined") return () => {};
      const handleStorage = (e: StorageEvent) => {
        if (e.key === storageKey) callback();
      };
      window.addEventListener("storage", handleStorage);
      window.addEventListener("yeneloot:admin-nav-change", callback);
      return () => {
        window.removeEventListener("storage", handleStorage);
        window.removeEventListener("yeneloot:admin-nav-change", callback);
      };
    },
    [storageKey]
  );

  const getSnapshot = useCallback(() => {
    try {
      const saved = localStorage.getItem(storageKey);
      if (saved !== null) return saved;
    } catch {}
    return defaultCategory;
  }, [storageKey, defaultCategory]);

  const getServerSnapshot = useCallback(() => defaultCategory, [defaultCategory]);

  const openGroup = useSyncExternalStore(subscribe, getSnapshot, getServerSnapshot);

  const toggleGroup = (groupId: string) => {
    const nextGroup = openGroup === groupId ? "" : groupId;
    try {
      localStorage.setItem(storageKey, nextGroup);
    } catch {}
    if (typeof window !== "undefined") {
      window.dispatchEvent(new Event("yeneloot:admin-nav-change"));
    }
  };

  return (
    <nav className="admin-sidebar-nav" aria-label="Admin navigation">
      {ADMIN_NAV_DEFINITIONS.map((group) => {
        const visibleItems = group.items.filter(
          (item) => !item.permission || hasPermission(userRole, item.permission),
        );
        if (!visibleItems.length) return null;

        const isOpen = openGroup === group.id;
        const GroupIcon = ICONS[group.icon] || Layers;
        const hasActiveItem = visibleItems.some((item) =>
          item.href === "/admin" ? pathname === "/admin" : pathname.startsWith(item.href),
        );

        return (
          <div
            key={group.id}
            className={`admin-nav-accordion-group ${isOpen ? "open" : ""}`}
          >
            <button
              type="button"
              className={`admin-nav-accordion-header ${isOpen ? "open" : ""} ${hasActiveItem && !isOpen ? "has-active" : ""}`}
              onClick={() => toggleGroup(group.id)}
              aria-expanded={isOpen}
            >
              <span className="admin-nav-accordion-title">
                <GroupIcon size={16} className="admin-group-icon" />
                <span className="admin-group-name">{group.title}</span>
                {hasActiveItem && !isOpen && (
                  <span className="active-dot" title="Active page inside" />
                )}
              </span>
              <ChevronDown
                size={14}
                className={`admin-nav-chevron ${isOpen ? "open" : ""}`}
              />
            </button>

            {isOpen && (
              <div className="admin-nav-accordion-content">
                {visibleItems.map((item) => {
                  const isActive =
                    item.href === "/admin"
                      ? pathname === "/admin"
                      : pathname.startsWith(item.href);
                  const ItemIcon = ICONS[item.icon] || LayoutDashboard;

                  return (
                    <Link
                      key={item.href}
                      href={item.href}
                      className={`admin-nav-item ${isActive ? "active" : ""}`}
                      aria-current={isActive ? "page" : undefined}
                    >
                      <ItemIcon size={16} />
                      <span>{item.title}</span>
                      {item.badge && badges?.[item.badge] ? (
                        <b className="admin-nav-badge" aria-label={`${badges[item.badge]} waiting`}>
                          {badges[item.badge] > 99 ? "99+" : badges[item.badge]}
                        </b>
                      ) : null}
                    </Link>
                  );
                })}
              </div>
            )}
          </div>
        );
      })}
    </nav>
  );
}
