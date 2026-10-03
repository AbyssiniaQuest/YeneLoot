"use client";
import { useRouter } from "next/navigation";
import { useState } from "react";
import { toast } from "sonner";
import { Loader2 } from "lucide-react";
import { adminPost } from "./admin-forms";
export function BulkCatalogForm({ children }: { children: React.ReactNode }) {
  const router = useRouter(),
    [busy, setBusy] = useState(false);
  return (
    <form
      className="panel"
      onSubmit={async (e) => {
        e.preventDefault();
        const data = new FormData(e.currentTarget),
          ids = data.getAll("selected"),
          action = String(data.get("action"));
        if (!ids.length) {
          toast.error("Select at least one game");
          return;
        }
        setBusy(true);
        try {
          if (action === "sync") {
            for (const gameId of ids)
              await adminPost("/api/admin/sync", { type: "catalog", gameId });
          } else {
            const [field, enabled] = action.split(":");
            await adminPost("/api/admin/entities", {
              collection: "games",
              action: "bulk",
              ids,
              field,
              enabled: enabled === "true",
            });
          }
          toast.success(`${ids.length} games updated`);
          router.refresh();
        } catch (e) {
          toast.error(e instanceof Error ? e.message : "Bulk update failed");
        } finally {
          setBusy(false);
        }
      }}
    >
      <div className="toolbar">
        <label>
          Selected games
          <select name="action">
            {[
              ["isApproved:true", "Approve"],
              ["isApproved:false", "Unapprove"],
              ["isVisible:true", "Show"],
              ["isVisible:false", "Hide"],
              ["isFeatured:true", "Feature"],
              ["isFeatured:false", "Unfeature"],
              ["sync", "Sync"],
            ].map(([v, t]) => (
              <option value={v} key={v}>
                {t}
              </option>
            ))}
          </select>
        </label>
        <button
          className="button button-outline"
          disabled={busy}
          aria-busy={busy || undefined}
          type="submit"
        >
          {busy && (
            <Loader2 size={16} className="button-spinner" aria-hidden="true" />
          )}
          Apply to selected
        </button>
      </div>
      {children}
    </form>
  );
}
