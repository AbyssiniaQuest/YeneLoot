import { PortalListRefresh } from "@/components/portal-list-refresh";
import Link from "next/link";
import { customerPage } from "@/server/portal-page";
import { readOperationalState as readState } from "@/server/repository";
import { unreadCount } from "@/lib/portal-workflow";
import { label } from "@/lib/utils";
export default async function Chats() {
  const p = await customerPage("/account/chats"),
    s = await readState(),
    chats = s.conversations
      .filter((c) => c.customerId === p.id)
      .sort((a, b) => b.updatedAt.localeCompare(a.updatedAt));
  return (
    <section className="panel"><PortalListRefresh />
      <h2>Your conversations</h2>
      {chats.map((c) => (
        <Link prefetch={false} className="portal-row" href={`/account/chats/${c.id}`} key={c.id}>
          <span>
            <strong>{c.topic}</strong>
            <small>
              {c.orderId ? "Order chat" : "Support"} · {label(c.status)}
            </small>
          </span>
          <span>
            {unreadCount(s, c, p.id) || ""}
            <small>{new Date(c.updatedAt).toLocaleDateString()}</small>
          </span>
        </Link>
      ))}
      {!chats.length && <p>No conversations yet.</p>}
      <Link prefetch={false} className="button button-outline" href="/account/support">
        Start a support conversation
      </Link>
    </section>
  );
}
