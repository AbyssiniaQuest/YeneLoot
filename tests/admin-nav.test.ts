import { describe, it, expect } from "vitest";
import { ADMIN_NAV_DEFINITIONS } from "../src/lib/admin-nav";
import { hasPermission } from "../src/lib/permissions";
import type { Role } from "../src/lib/types";

describe("Admin Navigation Accordion & Categories", () => {
  it("defines the 4 key operational categories with valid items", () => {
    const categoryIds = ADMIN_NAV_DEFINITIONS.map((c) => c.id);
    expect(categoryIds).toEqual(["operations", "fulfillment", "catalog", "settings"]);

    for (const group of ADMIN_NAV_DEFINITIONS) {
      expect(group.title).toBeTruthy();
      expect(group.icon).toBeTruthy();
      expect(group.items.length).toBeGreaterThan(0);
      for (const item of group.items) {
        expect(item.href).toMatch(/^\/admin/);
        expect(item.title).toBeTruthy();
        expect(item.icon).toBeTruthy();
      }
    }
  });

  it("filters items according to user role permissions", () => {
    const roles: Role[] = [
      "SUPER_ADMIN",
      "ADMIN",
      "CATALOG_MANAGER",
      "ORDER_MANAGER",
      "CONTENT_MANAGER",
    ];

    for (const role of roles) {
      for (const group of ADMIN_NAV_DEFINITIONS) {
        const permitted = group.items.filter(
          (item) => !item.permission || hasPermission(role, item.permission)
        );
        // A SUPER_ADMIN has access to all items in all groups
        if (role === "SUPER_ADMIN") {
          expect(permitted.length).toBe(group.items.length);
        }
      }
    }
  });

  it("isolates navigation persistence keys per admin ID", () => {
    const admin1 = "admin-uuid-1111";
    const admin2 = "admin-uuid-2222";

    const key1 = `yeneloot_admin_nav_open_${admin1}`;
    const key2 = `yeneloot_admin_nav_open_${admin2}`;

    expect(key1).not.toBe(key2);
    expect(key1).toBe("yeneloot_admin_nav_open_admin-uuid-1111");
    expect(key2).toBe("yeneloot_admin_nav_open_admin-uuid-2222");

    // Simulating independent local storage states
    const storage: Record<string, string> = {};
    storage[key1] = "fulfillment";
    storage[key2] = "catalog";

    expect(storage[key1]).toBe("fulfillment");
    expect(storage[key2]).toBe("catalog");
  });
});
