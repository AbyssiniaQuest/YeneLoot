"use client";
import { useState } from "react";
import { useRouter } from "next/navigation";
import { toast } from "sonner";
import { Button } from "./ui/button";
import { adminPost } from "./admin-forms";
export function SellerAssignment({
  orderId,
  currentId,
  suggestedId,
  accounts,
}: {
  orderId: string;
  currentId: string | null;
  suggestedId: string | null;
  accounts: { id: string; displayName: string; label: string }[];
}) {
  const [selected, setSelected] = useState(currentId ?? suggestedId ?? ""),
    [confirmed, setConfirmed] = useState(false),
    [busy, setBusy] = useState(false),
    router = useRouter();
  const changing = Boolean(currentId && selected !== currentId);
  return (
    <form
      className="form-stack"
      onSubmit={async (e) => {
        e.preventDefault();
        setBusy(true);
        const data = new FormData(e.currentTarget);
        try {
          await adminPost("/api/admin/orders", {
            action: "assign-seller",
            orderId,
            sellerAccountId: selected,
            note: String(data.get("reason") ?? ""),
            confirmReassignment: confirmed,
          });
          toast.success("Seller assignment saved");
          setConfirmed(false);
          router.refresh();
        } catch (e) {
          toast.error(e instanceof Error ? e.message : "Assignment failed");
        } finally {
          setBusy(false);
        }
      }}
    >
      <label>
        {currentId ? "Change Seller Account" : "Assign Seller Account"}
        <select
          required
          value={selected}
          onChange={(e) => {
            setSelected(e.target.value);
            setConfirmed(false);
          }}
        >
          <option value="">Choose an active account</option>
          {accounts.map((a) => (
            <option value={a.id} key={a.id}>
              {a.label} · {a.displayName}
              {a.id === suggestedId ? " (suggested)" : ""}
            </option>
          ))}
        </select>
      </label>
      {!accounts.length && (
        <p className="notice">
          No enabled active accounts are accepting orders for this region.
          Configure an account in Epic Accounts.
        </p>
      )}
      <label>
        Assignment reason {changing ? "*" : "(optional)"}
        <input name="reason" maxLength={4000} required={changing} />
      </label>
      {changing && (
        <div className="notice">
          <label className="checkbox-row">
            <input
              type="checkbox"
              checked={confirmed}
              onChange={(e) => setConfirmed(e.target.checked)}
              required
            />
            <span>
              The customer has already been instructed to add the currently
              assigned Epic account. Changing accounts requires a new friend
              request and restarts the friendship waiting period. I confirm this
              change and will notify the customer.
            </span>
          </label>
        </div>
      )}
      <Button
        type="submit"
        disabled={
          busy ||
          !selected ||
          selected === currentId ||
          (changing && !confirmed)
        }
      >
        Save seller assignment
      </Button>
    </form>
  );
}
