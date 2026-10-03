"use client";
import { useEffect, useState } from "react";
import { useRouter } from "next/navigation";
import { toast } from "sonner";
import type { EpicFriendshipRequest } from "@/lib/epic-types";
import { customerText } from "@/lib/epic-defaults";
import { CopyableValue } from "./copyable-value";
import { Button } from "./ui/button";
export function FriendshipCountdown({
  eligibleAt,
  verifiedAt,
  timezone,
  initialNow,
}: {
  eligibleAt: string | null;
  verifiedAt: string | null;
  timezone: string;
  initialNow: string;
}) {
  const [now, setNow] = useState(Date.parse(initialNow));
  useEffect(() => {
    const timer = setInterval(() => setNow(Date.now()), 1000);
    return () => clearInterval(timer);
  }, []);
  if (verifiedAt) return <p className="notice">Friendship manually verified</p>;
  if (!eligibleAt)
    return <p className="help-text">Waiting for a friend request</p>;
  const left = Math.max(0, Date.parse(eligibleAt) - now);
  return (
    <div className="friendship-countdown">
      <strong>
        {left > 0
          ? `${Math.floor(left / 3600000)}h ${Math.floor(left / 60000) % 60}m ${Math.floor(left / 1000) % 60}s remaining`
          : "Ready for manual check"}
      </strong>
      <p>
        Estimated eligibility:{" "}
        <time dateTime={eligibleAt}>
          {new Date(eligibleAt).toLocaleString("en-GB", { timeZone: timezone })}{" "}
          ({timezone})
        </time>
      </p>
      <small>
        Eligibility and availability still need manual verification.
      </small>
    </div>
  );
}
export function RefreshOrder() {
  const router = useRouter();
  useEffect(() => {
    const interval = setInterval(() => {if(!document.hidden) router.refresh();}, 30000);
    return () => clearInterval(interval);
  }, [router]);
  return (
    <Button variant="outline" onClick={() => router.refresh()}>
      Refresh order status
    </Button>
  );
}
export function CustomerFriendship({
  orderId,
  record,
  waitHours,
  timezone,
  initialNow,
  instructions,
  confirmationText,
  waitingText,
  closed,
}: {
  orderId: string;
  record: EpicFriendshipRequest;
  waitHours: number;
  timezone: string;
  initialNow: string;
  instructions: string;
  confirmationText: string;
  waitingText: string;
  closed: boolean;
}) {
  const [confirmed, setConfirmed] = useState(false),
    [mode, setMode] = useState("now"),
    [sent, setSent] = useState(""),
    [busy, setBusy] = useState(false),
    [error, setError] = useState(""),
    router = useRouter();
  return (
    <section className="panel form-stack">
      <h2>
        {record.sentAt
          ? "Friend Request Received"
          : "Add this Epic Games account"}
      </h2>
      <CopyableValue
        value={record.sellerDisplayNameSnapshot}
        label="Assigned YeneLoot Epic username"
        epic
      />
      {record.sentAt ? (
        <>
          <p className="preserve-lines">
            {customerText(waitingText, {
              seller: record.sellerDisplayNameSnapshot,
              hours: waitHours,
              date:
                new Date(record.estimatedEligibleAt!).toLocaleString("en-GB", {
                  timeZone: timezone,
                }) +
                " (" +
                timezone +
                ")",
            })}
          </p>
          <FriendshipCountdown
            eligibleAt={record.estimatedEligibleAt}
            verifiedAt={record.verifiedAt}
            timezone={timezone}
            initialNow={initialNow}
          />
        </>
      ) : (
        <>
          <p className="preserve-lines">{instructions}</p>
          {!closed && (
            <form
              className="form-stack"
              onSubmit={async (e) => {
                e.preventDefault();
                setBusy(true);
                setError("");
                try {
                  const response = await fetch(
                    `/api/orders/${orderId}/friendship`,
                    {
                      method: "POST",
                      headers: { "Content-Type": "application/json" },
                      body: JSON.stringify({
                        sellerAccountId: record.sellerEpicAccountId,
                        friendshipId: record.id,
                        confirmed,
                        sentAt:
                          mode === "now"
                            ? new Date().toISOString()
                            : new Date(sent).toISOString(),
                      }),
                    },
                  );
                  const data = await response.json();
                  if (!response.ok) throw new Error(data.error);
                  toast.success("Friend request recorded");
                  router.refresh();
                } catch (e) {
                  setError(
                    e instanceof Error
                      ? e.message
                      : "Could not save your request",
                  );
                } finally {
                  setBusy(false);
                }
              }}
            >
              <label className="checkbox-row">
                <input
                  type="checkbox"
                  checked={confirmed}
                  onChange={(e) => setConfirmed(e.target.checked)}
                  required
                />
                <span>{confirmationText}</span>
              </label>
              <label>
                When did you send it?
                <select value={mode} onChange={(e) => setMode(e.target.value)}>
                  <option value="now">Just now</option>
                  <option value="choose">Choose Date &amp; Time</option>
                </select>
              </label>
              {mode === "choose" && (
                <label>
                  Friend request date and time
                  <input
                    type="datetime-local"
                    required
                    value={sent}
                    onChange={(e) => setSent(e.target.value)}
                  />
                  <small>
                    Enter the time in your device’s local timezone. We store the
                    corresponding UTC time.
                  </small>
                </label>
              )}
              {error && (
                <p role="alert" className="error-notice">
                  {error}
                </p>
              )}
              <Button type="submit" loading={busy} disabled={busy || !confirmed}>
                {busy ? "Saving…" : "Confirm friend request"}
              </Button>
            </form>
          )}
        </>
      )}
    </section>
  );
}
