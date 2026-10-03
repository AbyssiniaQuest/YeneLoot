"use client";
import { useState } from "react";
import { useRouter } from "next/navigation";
import { toast } from "sonner";
import { adminPost } from "./admin-forms";
import { Button } from "./ui/button";
export function ApprovalActions({
  orderId,
  approved,
  paid,
}: {
  orderId: string;
  approved: boolean;
  paid: boolean;
}) {
  const [note, setNote] = useState(""),
    [showDecline, setShowDecline] = useState(false),
    [currentApproved, setCurrentApproved] = useState(approved),
    [busy, setBusy] = useState(false),
    router = useRouter();
  async function act(action: string) {
    setBusy(true);
    try {
      await adminPost("/api/admin/orders", { orderId, action, note });
      setCurrentApproved(action === "approve-availability");
      setShowDecline(false);
      setNote("");
      toast.success(
        action === "approve-availability"
          ? "Availability approved"
          : "Item marked unavailable",
      );
      router.refresh();
    } catch (e) {
      toast.error(e instanceof Error ? e.message : "Could not save");
    } finally {
      setBusy(false);
    }
  }
  return (
    <div className="form-stack">
      <div className="button-row">
        <Button
          loading={busy} disabled={busy}
          onClick={() => act("approve-availability")}
        >
          {currentApproved ? "Renew approval" : "Approve availability"}
        </Button>
        <Button
          variant="outline"
          loading={busy} disabled={busy || paid}
          onClick={() => setShowDecline((value) => !value)}
        >
          Mark unavailable
        </Button>
      </div>
      {showDecline && (
        <div className="form-stack">
          <label>
            Tell the customer why this item is unavailable
            <textarea
              value={note}
              onChange={(event) => setNote(event.target.value)}
              maxLength={4000}
              rows={3}
              required
            />
          </label>
          <Button variant="destructive" loading={busy} disabled={busy || !note.trim()} onClick={() => act("decline-availability")}>
            Confirm unavailable
          </Button>
        </div>
      )}
    </div>
  );
}
export function ReturningFriendshipActions({
  orderId,
  relationshipId,
  sellerName,
  verifiedAt,
  compatible,
}: {
  orderId: string;
  relationshipId: string;
  sellerName: string;
  verifiedAt: string;
  compatible: boolean;
}) {
  const [confirmed, setConfirmed] = useState(false),
    [busy, setBusy] = useState(false),
    router = useRouter();
  return (
    <div className="saved-friendship">
      <strong>{sellerName}</strong>
      <small>
        Last checked: {new Date(verifiedAt).toLocaleDateString("en-GB")}
      </small>
      {compatible ? (
        <>
          <label className="checkbox-row">
            <input
              type="checkbox"
              checked={confirmed}
              onChange={(e) => setConfirmed(e.target.checked)}
            />
            <span>
              I checked in Epic: this is the same recipient and the friendship
              with this seller is still active.
            </span>
          </label>
          <Button
            variant="outline"
            loading={busy} disabled={busy || !confirmed}
            onClick={async () => {
              setBusy(true);
              try {
                await adminPost("/api/admin/orders", {
                  orderId,
                  action: "reuse-friendship",
                  relationshipId,
                  confirmed,
                });
                toast.success("Friendship reconfirmed for this order");
                router.refresh();
              } catch (e) {
                toast.error(
                  e instanceof Error ? e.message : "Could not reconfirm",
                );
              } finally {
                setBusy(false);
              }
            }}
          >
            Reconfirm saved friendship
          </Button>
        </>
      ) : (
        <p className="help-text">
          A different seller is assigned. Change the seller explicitly below
          before reusing this relationship.
        </p>
      )}
    </div>
  );
}
export function RevokeFriendship({ id }: { id: string }) {
  const [reason, setReason] = useState(""),
    [confirmed, setConfirmed] = useState(false),
    [busy, setBusy] = useState(false),
    router = useRouter();
  return (
    <details>
      <summary>Revoke saved friendship</summary>
      <div className="form-stack">
        <label>
          Reason
          <input
            value={reason}
            onChange={(e) => setReason(e.target.value)}
            maxLength={1000}
          />
        </label>
        <label className="checkbox-row">
          <input
            type="checkbox"
            checked={confirmed}
            onChange={(e) => setConfirmed(e.target.checked)}
          />
          <span>
            I confirm this relationship is no longer valid. Open orders using it
            must complete a new friend request.
          </span>
        </label>
        <Button
          variant="destructive"
          loading={busy} disabled={busy || !confirmed || !reason.trim()}
          onClick={async () => {
            setBusy(true);
            try {
              await adminPost("/api/admin/friendships", {
                id,
                reason,
                confirmed,
              });
              toast.success("Saved friendship revoked");
              router.refresh();
            } catch (e) {
              toast.error(e instanceof Error ? e.message : "Could not revoke");
            } finally {
              setBusy(false);
            }
          }}
        >
          Revoke friendship
        </Button>
      </div>
    </details>
  );
}
