import Link from "next/link";
import type { State } from "@/lib/types";
import { CopyableValue } from "./copyable-value";
import { RevokeFriendship } from "./workflow-actions";
export function SavedFriendshipsAdmin({
  state: s,
  query = "",
}: {
  state: State;
  query?: string;
}) {
  const rows = s.verifiedFriendships
    .filter((r) =>
      [r.customerEpicUsernameSnapshot, r.sellerDisplayNameSnapshot].some((n) =>
        n.toLowerCase().includes(query.toLowerCase()),
      ),
    )
    .sort((a, b) => b.updatedAt.localeCompare(a.updatedAt));
  return (
    <>
      <div className="admin-heading">
        <div>
          <span className="eyebrow">RETURNING CUSTOMERS</span>
          <h1>Saved friendships</h1>
          <p>
            Relationships you verified manually. Reconfirm them from a new order
            before reuse.
          </p>
        </div>
      </div>
      <form className="toolbar">
        <label>
          Find a recipient or seller
          <input
            name="q"
            defaultValue={query}
            placeholder="Epic display name"
          />
        </label>
        <button className="button button-outline">Search</button>
      </form>
      <div className="seller-account-grid">
        {rows.map((r) => (
          <article className="panel form-stack" key={r.id}>
            <span className="status-badge">{r.status}</span>
            <CopyableValue
              value={r.customerEpicUsernameSnapshot}
              label="Customer Epic"
              epic
            />
            <CopyableValue
              value={r.sellerDisplayNameSnapshot}
              label="Seller Epic"
              epic
            />
            <p>
              Last verified:{" "}
              {new Date(r.verifiedAt).toLocaleString("en-GB", {
                timeZone: s.settings.timezone,
              })}
            </p>
            <Link prefetch={false}
              className="text-link"
              href={`/admin/orders/${r.sourceOrderId}`}
            >
              View source order →
            </Link>
            {r.status === "ACTIVE" ? (
              <RevokeFriendship id={r.id} />
            ) : (
              <p>{r.note}</p>
            )}
          </article>
        ))}
      </div>
      {!rows.length && (
        <div className="empty-state">
          <h2>No saved friendships yet.</h2>
          <p>
            Verifying an order’s friendship saves the relationship here for
            future manual reconfirmation.
          </p>
        </div>
      )}
    </>
  );
}
