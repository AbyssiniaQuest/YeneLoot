"use client";
import { useState } from "react";
import { useRouter } from "next/navigation";
import { toast } from "sonner";
import { CopyableValue } from "./copyable-value";
import { adminPost } from "./admin-forms";

/**
 * The three things needed to deliver from a phone: copy the customer's Epic
 * name, see which Epic account to send from, and mark the order delivered.
 */
export function OrderQuickActions({
  orderId,
  epicUsername,
  botName,
  canComplete,
  needsConfirmation,
}: {
  orderId: string;
  epicUsername: string;
  botName?: string;
  canComplete: boolean;
  needsConfirmation: boolean;
}) {
  const [busy, setBusy] = useState(false),
    [confirmed, setConfirmed] = useState(false),
    router = useRouter();
  return (
    <section className="panel order-quick-actions" aria-label="Delivery essentials">
      {epicUsername && (
        <CopyableValue value={epicUsername} label="Customer Epic name" epic />
      )}
      <CopyableValue
        value={botName || "Not assigned yet"}
        label="Send from Epic account"
      />
      {canComplete && (
        <div className="quick-complete">
          {needsConfirmation && (
            <label className="checkbox-row">
              <input
                type="checkbox"
                checked={confirmed}
                onChange={(e) => setConfirmed(e.target.checked)}
              />
              <span>I sent the delivery in the order conversation.</span>
            </label>
          )}
          <button
            type="button"
            className="button button-primary"
            disabled={busy || (needsConfirmation && !confirmed)}
            onClick={async () => {
              setBusy(true);
              try {
                await adminPost("/api/admin/orders", {
                  orderId,
                  action: "complete",
                  confirmed: true,
                });
                toast.success("Order marked delivered");
                router.refresh();
              } catch (e) {
                toast.error(e instanceof Error ? e.message : "Update failed");
              } finally {
                setBusy(false);
              }
            }}
          >
            {busy ? "Saving…" : "Mark delivered"}
          </button>
        </div>
      )}
    </section>
  );
}

/** One tap to give the order the best available Epic account (the same rule as automatic assignment). */
export function AssignBotButton({
  orderId,
  sellerAccountId,
  botName,
}: {
  orderId: string;
  sellerAccountId: string;
  botName: string;
}) {
  const [busy, setBusy] = useState(false),
    router = useRouter();
  return (
    <section className="panel order-quick-actions" aria-label="Assign Epic account">
      <button
        type="button"
        className="button button-primary"
        disabled={busy}
        onClick={async () => {
          setBusy(true);
          try {
            await adminPost("/api/admin/orders", {
              orderId,
              action: "assign-seller",
              sellerAccountId,
              note: "Assigned from the order chat",
            });
            toast.success(`${botName} assigned`);
            router.refresh();
          } catch (e) {
            toast.error(e instanceof Error ? e.message : "Update failed");
          } finally {
            setBusy(false);
          }
        }}
      >
        {busy ? "Assigning…" : `Assign ${botName}`}
      </button>
    </section>
  );
}
