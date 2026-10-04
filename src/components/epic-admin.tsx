import { approvalFor } from "@/lib/manual-workflow";
import type { State, Order } from "@/lib/types";
import {
  activeFriendship,
  isUnverifiedFriendship,
  orderRequirements,
  sellerAvailable,
} from "@/lib/epic-workflow";
import { CopyableValue } from "./copyable-value";
import { FriendshipCountdown } from "./friendship-flow";
import { ActionButton } from "./admin-forms";
import { SellerAssignment } from "./seller-assignment";
import { EpicAccountsExecutiveTable } from "./epic-admin-table";

export function EpicAccountsAdmin({
  state: s,
  canManageBots = true,
}: {
  state: State;
  canManageBots?: boolean;
}) {
  return <EpicAccountsExecutiveTable state={s} canManageBots={canManageBots} />;
}

export function OrderEpicAdmin({
  state: s,
  order: o,
  initialNow,
}: {
  state: State;
  order: Order;
  initialNow: string;
}) {
  const r = activeFriendship(s, o),
    requirement = orderRequirements(s, o),
    closed = ["COMPLETED", "CANCELLED", "REFUNDED", "FAILED"].includes(
      o.status,
    );
  return (
    <>
      <div className="two-column">
        <section className="panel form-stack">
          <h2>Customer gaming accounts</h2>
          {s.gamingIdentities
            .filter((i) => i.orderId === o.id)
            .map((i) => (
              <CopyableValue
                key={i.id}
                value={i.username}
                label={i.customPlatformName || i.platformNameSnapshot}
                epic={i.isPrimary}
              />
            ))}
          {o.supportTelegramUsernameSnapshot && (
            <CopyableValue
              value={o.supportTelegramUsernameSnapshot ?? ""}
              label="Assigned Telegram support"
            />
          )}
          {o.telegramUsername && (
            <CopyableValue
              value={o.telegramUsername}
              label="Customer Telegram username"
            />
          )}
          <CopyableValue value={o.orderNumber} label="Order number" />
          <small>
            Customer-confirmed details; no automatic Epic identity verification.
          </small>
        </section>
        {requirement.requireFriendRequest && (
          <section className="panel form-stack">
            <h2>Seller account</h2>
            {r ? (
              <CopyableValue
                value={r.sellerDisplayNameSnapshot}
                label={
                  s.sellerAccounts.find((a) => a.id === o.sellerAccountId)
                    ?.label ?? "Assigned Epic username"
                }
                epic
              />
            ) : (
              <p>Awaiting manual assignment</p>
            )}
            {!closed && (
              <SellerAssignment
                key={o.sellerAccountId ?? "unassigned"}
                orderId={o.id}
                currentId={o.sellerAccountId}
                suggestedId={requirement.suggestedSellerAccountId}
                accounts={s.sellerAccounts
                  .filter((a) => sellerAvailable(a, o.customerRegion))
                  .map((a) => ({
                    id: a.id,
                    label: a.label,
                    displayName: a.displayName,
                  }))}
              />
            )}
          </section>
        )}
      </div>
      <section className="panel form-stack">
        <h2>Fulfillment desk</h2>
        {requirement.requireFriendRequest && (
          <>
            <h3>Friendship</h3>
            <p>
              Request sent:{" "}
              {r?.sentAt
                ? new Date(r.sentAt).toLocaleString("en-GB", {
                    timeZone: s.settings.timezone,
                  })
                : "Not recorded"}
            </p>
            <p>{requirement.friendshipWaitHours}-hour configured wait</p>
            <FriendshipCountdown
              eligibleAt={r?.estimatedEligibleAt ?? null}
              verifiedAt={r?.verifiedAt ?? null}
              timezone={s.settings.timezone}
              initialNow={initialNow}
            />
          </>
        )}
        {!closed && (
          <div className="button-row">
            {requirement.requireFriendRequest &&
              r?.sentAt &&
              !r.verifiedAt &&
              isUnverifiedFriendship(o) && (
                <p className="muted">
                  Epic could not confirm this friendship, so the customer’s
                  claimed time was not used. Check the Epic account, then use
                  “Additional order actions” → “Verify friendship manually”
                  with a note saying how you verified it.
                </p>
              )}
            {requirement.requireFriendRequest &&
              r?.sentAt &&
              !r.verifiedAt &&
              !isUnverifiedFriendship(o) && (
              <ActionButton
                url="/api/admin/orders"
                payload={{ orderId: o.id, action: "verify-friendship" }}
                disabled={
                  !r.estimatedEligibleAt ||
                  Date.parse(r.estimatedEligibleAt) > Date.parse(initialNow)
                }
              >
                Verify Friendship
              </ActionButton>
            )}
            {!o.customerId &&
              o.paymentStatus !== "VERIFIED" &&
              approvalFor(s, o)?.status === "APPROVED" && (
                <ActionButton
                  url="/api/admin/orders"
                  payload={{ orderId: o.id, action: "verify-payment" }}
                >
                  Verify Payment
                </ActionButton>
              )}
            <ActionButton
              url="/api/admin/orders"
              payload={{ orderId: o.id, action: "processing" }}
              disabled={
                o.paymentStatus !== "VERIFIED" ||
                (requirement.requireFriendRequest &&
                  r?.status !== "VERIFIED") ||
                ["PENDING", "PROCESSING"].includes(o.refundStatus) ||
                o.fulfillmentStatus === "PROCESSING"
              }
            >
              Process delivery
            </ActionButton>
            <p className="help-text">
              After sending the delivery, use “More actions, refunds and notes”
              to confirm completion.
            </p>
          </div>
        )}
        <p className="help-text">
          Verify payment against the actual account. Confirm friendship, product
          availability, recipient ownership and region in Epic before
          fulfilling. These actions record your manual checks.
        </p>
      </section>
      {requirement.requireFriendRequest && (
        <details className="panel">
          <summary>Seller assignment and friendship history</summary>
          {s.sellerAssignments
            .filter((h) => h.orderId === o.id)
            .map((h) => (
              <div className="history-row" key={h.id}>
                <span>
                  {new Date(h.createdAt).toLocaleString("en-GB", {
                    timeZone: s.settings.timezone,
                  })}
                </span>
                <p>
                  {s.sellerAccounts.find(
                    (a) => a.id === h.previousSellerAccountId,
                  )?.label ?? "Unassigned"}{" "}
                  →{" "}
                  {
                    s.sellerAccounts.find((a) => a.id === h.newSellerAccountId)
                      ?.label
                  }{" "}
                  · {h.reason}
                  <small>
                    {s.staff.find((a) => a.id === h.changedByAdminId)
                      ?.displayName ?? "System"}
                  </small>
                </p>
              </div>
            ))}
          {s.friendshipRequests
            .filter((f) => f.orderId === o.id)
            .map((f) => (
              <div className="record-row" key={f.id}>
                <CopyableValue
                  value={f.sellerDisplayNameSnapshot}
                  label={f.status}
                  epic
                />
                <p>
                  Sent: {f.sentAt ?? "Not recorded"}
                  <br />
                  Eligibility: {f.estimatedEligibleAt ?? "Not recorded"}
                </p>
              </div>
            ))}
        </details>
      )}
    </>
  );
}
