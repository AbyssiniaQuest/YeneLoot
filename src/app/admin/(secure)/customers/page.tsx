import Link from "next/link";
import { requireAdmin } from "@/server/auth";
import { readOperationalState as readState } from "@/server/repository";
export default async function Customers({
  searchParams,
}: {
  searchParams: Promise<{ q?: string }>;
}) {
  await requireAdmin("customers");
  const s = await readState(),
    { q } = await searchParams;
  return (
    <>
      <h1>Customers</h1>
      <form className="panel portal-filter">
        <label>
          Find customer
          <input
            name="q"
            defaultValue={q}
            placeholder="Username or display name"
          />
        </label>
        <button className="button button-primary">Search</button>
      </form>
      <section className="panel">
        {s.customerProfiles
          .filter(
            (p) =>
              !q ||
              `${p.username} ${p.displayName}`
                .toLowerCase()
                .includes(q.toLowerCase()),
          )
          .map((p) => (
            <details className="portal-customer" key={p.id}>
              <summary>
                {p.displayName || p.username} · @{p.username}
              </summary>
              <p>
                {p.phone || "No phone provided"} ·{" "}
                {p.telegramUsername || "No Telegram provided"}
              </p>
              <h3>Orders</h3>
              {s.orders
                .filter((o) => o.customerId === p.id)
                .map((o) => (
                  <Link prefetch={false}
                    className="portal-row"
                    key={o.id}
                    href={`/admin/orders/${o.id}`}
                  >
                    {o.orderNumber} · {o.productTitleSnapshot}
                  </Link>
                ))}
              <h3>Conversations</h3>
              {s.conversations
                .filter((c) => c.customerId === p.id)
                .map((c) => (
                  <Link prefetch={false}
                    className="portal-row"
                    key={c.id}
                    href={`/admin/chats/${c.id}`}
                  >
                    {c.topic}
                  </Link>
                ))}
            </details>
          ))}
      </section>
    </>
  );
}
