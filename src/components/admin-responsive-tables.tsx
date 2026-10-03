"use client";
import { useEffect } from "react";
import { usePathname } from "next/navigation";
// Keep the semantic table on desktop and label its cells for mobile card layouts.
export function AdminResponsiveTables() {
  const pathname = usePathname();
  useEffect(() => {
    const root = document.querySelector(".admin-main");
    if (!root) return;
    const label = () => {
      for (const table of root.querySelectorAll("table")) {
        // Tables with their own card layout opt out of the generic one.
        if (table.hasAttribute("data-custom-cards")) continue;
        const headings = [...table.querySelectorAll("thead th")].map(
          (h) => h.textContent?.trim() || "",
        );
        table.classList.add("responsive-admin-table");
        for (const row of table.querySelectorAll("tbody tr")) {
          [...row.querySelectorAll(":scope > td")].forEach((cell, index) => {
            cell.setAttribute("data-label", headings[index] ?? "");
          });
        }
      }
    };
    label();
    const observer = new MutationObserver(label);
    observer.observe(root, { childList: true, subtree: true });
    return () => observer.disconnect();
  }, [pathname]);
  return null;
}
