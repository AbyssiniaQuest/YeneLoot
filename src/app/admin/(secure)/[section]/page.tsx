import { SavedFriendshipsAdmin } from "@/components/saved-friendships-admin";
import { EpicAccountsAdmin } from "@/components/epic-admin";
import { orderMatchesSearch } from "@/lib/epic-workflow";
import Link from "next/link";
import { notFound } from "next/navigation";
import { subDays, startOfMonth, endOfMonth, subMonths, format } from "date-fns";
import { currentAdmin } from "@/server/auth";
import { readOperationalState as readState, serviceClient, supabaseConfigured } from "@/server/repository";
import { hasPermission, type Permission } from "@/lib/permissions";
import { calculateAnalytics } from "@/lib/business";
import { etb } from "@/lib/utils";
import {
  CatalogAdmin,
  PricingAdmin,
  FortniteAdmin,
  ContentAdmin,
  SettingsAdmin,
  StaffAdmin,
  AdminHeading,
  OrderTable,
  StatCards,
} from "@/components/admin-views";
const access: Record<string, Permission> = {
  "epic-accounts": "fortnite",
  friendships: "orders",
  catalog: "catalog",
  pricing: "pricing",
  fortnite: "fortnite",
  orders: "orders",
  analytics: "analytics",
  content: "content",
  settings: "settings",
  staff: "staff",
  audit: "audit",
};
export default async function AdminSection({
  params,
  searchParams,
}: {
  params: Promise<{ section: string }>;
  searchParams: Promise<Record<string, string | undefined>>;
}) {
  const { section } = await params,
    q = await searchParams;
  if (!access[section]) notFound();
  const admin = await currentAdmin();
  if (!admin || !hasPermission(admin.role, access[section]))
    return (
      <div className="empty-state">
        <h1>Access restricted</h1>
        <p>Your role does not have permission to open this section.</p>
      </div>
    );
  const state = await readState();
  const page=Math.max(1,Math.floor(Number(q.page))||1);
  let catalogTotal:number|undefined;
  if(supabaseConfigured() && (section==="catalog" || section==="pricing")) {
   let query=serviceClient().from("games").select("data",{count:"exact"}).order("id").range((page-1)*20,page*20-1);
   if(q.q) query=query.ilike("data->>title","%"+q.q.replace(/[%_]/g,"").slice(0,100)+"%");
   const result=await query;
   if(result.error) throw new Error("Admin catalog temporarily unavailable");
   state.games=(result.data??[]).map(row=>row.data);catalogTotal=result.count??0;
   if(section==="pricing") {
    const ids=[...new Set(state.priceChanges.map(p=>p.gameId))];
    if(ids.length){const alerts=await serviceClient().from("games").select("data").in("id",ids);if(alerts.error)throw new Error("Price alerts unavailable");state.games=[...new Map([...state.games,...(alerts.data??[]).map(r=>r.data)].map(g=>[g.id,g])).values()];}
   }
  }
  if (section === "friendships")
    return <SavedFriendshipsAdmin state={state} query={q.q} />;
  if (section === "catalog")
    return (
      <CatalogAdmin
        state={state}
        query={q.q}
        page={page}
        total={catalogTotal}
      />
    );
  if (section === "epic-accounts") return <EpicAccountsAdmin state={state} />;
  if (section === "pricing") return <PricingAdmin state={state} />;
  if (section === "fortnite") return <FortniteAdmin state={state} />;
  if (section === "content") return <ContentAdmin state={state} />;
  if (section === "settings")
    return <SettingsAdmin state={state} section={q.section} />;
  if (section === "staff") return <StaffAdmin state={state} />;
  if (section === "audit")
    return (
      <>
        <AdminHeading
          title="Audit trail"
          description="Administrator changes, pricing updates, and operational actions."
        />
        <div className="panel table-scroll">
          <table className="responsive-admin-table">
            <thead>
              <tr>
                <th>Timestamp</th>
                <th>Administrator</th>
                <th>Action</th>
                <th>Entity</th>
                <th>Change</th>
              </tr>
            </thead>
            <tbody>
              {[...state.auditLogs]
                .reverse()
                .slice(0, 100)
                .map((a) => (
                  <tr key={a.id}>
                    <td>{new Date(a.createdAt).toLocaleString()}</td>
                    <td>
                      {state.staff.find((s) => s.id === a.adminId)
                        ?.displayName ?? a.adminId}
                    </td>
                    <td>{a.action}</td>
                    <td>{a.entityType}</td>
                    <td>
                      <details>
                        <summary>View before / after</summary>
                        <pre className="audit-json">
                          {JSON.stringify(
                            { before: a.beforeJson, after: a.afterJson },
                            null,
                            2,
                          )}
                        </pre>
                      </details>
                    </td>
                  </tr>
                ))}
            </tbody>
          </table>
          {!state.auditLogs.length && <p>No changes have been recorded yet.</p>}
        </div>
      </>
    );
  if (section === "orders") {
    const today = new Intl.DateTimeFormat("en-CA", {
      timeZone: state.settings.timezone,
      year: "numeric",
      month: "2-digit",
      day: "2-digit",
    }).format(new Date());

    const allCount = state.orders.length;
    const paymentReviewCount = state.orders.filter(
      (o) =>
        o.status === "AUTO_VERIFIED_AWAITING_ADMIN" ||
        o.paymentStatus === "AUTO_VERIFIED_AWAITING_ADMIN" ||
        o.status === "MANUAL_REVIEW" ||
        o.paymentStatus === "MANUAL_REVIEW" ||
        (o.paymentStatus === "PENDING" && o.status !== "CANCELLED" && o.status !== "COMPLETED"),
    ).length;
    const readyToDeliverCount = state.orders.filter(
      (o) =>
        o.paymentStatus === "VERIFIED" &&
        ["PENDING", "PROCESSING", "WAITING_FOR_FRIENDSHIP"].includes(o.status) &&
        o.fulfillmentStatus !== "DELIVERED",
    ).length;
    const waitingFriendshipCount = state.orders.filter(
      (o) => o.status === "WAITING_FOR_FRIENDSHIP",
    ).length;
    const completedCount = state.orders.filter(
      (o) => o.status === "COMPLETED" || o.fulfillmentStatus === "DELIVERED",
    ).length;

    const orders = state.orders
      .filter((o) => !q.q || orderMatchesSearch(state, o, q.q))
      .filter(
        (o) =>
          !q.filter ||
          (q.filter === "needs_payment_review" &&
            (o.status === "AUTO_VERIFIED_AWAITING_ADMIN" ||
              o.paymentStatus === "AUTO_VERIFIED_AWAITING_ADMIN" ||
              o.status === "MANUAL_REVIEW" ||
              o.paymentStatus === "MANUAL_REVIEW" ||
              (o.paymentStatus === "PENDING" && o.status !== "CANCELLED" && o.status !== "COMPLETED"))) ||
          (q.filter === "ready_to_deliver" &&
            o.paymentStatus === "VERIFIED" &&
            ["PENDING", "PROCESSING", "WAITING_FOR_FRIENDSHIP"].includes(o.status) &&
            o.fulfillmentStatus !== "DELIVERED") ||
          (q.filter === "AUTO_VERIFIED_AWAITING_ADMIN" &&
            (o.status === "AUTO_VERIFIED_AWAITING_ADMIN" ||
              o.paymentStatus === "AUTO_VERIFIED_AWAITING_ADMIN")) ||
          (q.filter === "MANUAL_REVIEW" &&
            (o.status === "MANUAL_REVIEW" ||
              o.paymentStatus === "MANUAL_REVIEW")) ||
          (q.filter === "today" && o.createdAt.startsWith(today)) ||
          (q.filter === "friendship" &&
            o.status === "WAITING_FOR_FRIENDSHIP") ||
          (q.filter === "ready" &&
            o.estimatedEligibilityAt &&
            !o.friendshipVerifiedAt &&
            Date.parse(o.estimatedEligibilityAt) <= new Date().getTime()) ||
          (q.filter === "unpaid" &&
            ["NOT_SUBMITTED", "PENDING", "REJECTED"].includes(
              o.paymentStatus,
            )) ||
          (q.filter === "paid" && o.paymentStatus === "VERIFIED") ||
          (q.filter === "refund" && o.refundStatus !== "NONE") ||
          (q.filter === "completed" &&
            (o.status === "COMPLETED" || o.fulfillmentStatus === "DELIVERED")) ||
          q.filter === o.status ||
          q.filter === o.orderType,
      )
      .sort((a, b) => b.createdAt.localeCompare(a.createdAt));
    const page = Math.max(1, Number(q.page) || 1);
    return (
      <>
        <AdminHeading
          title="Orders Command Center"
          description="Follow every purchase from verification, chat, bot assignment to delivery in one unified place."
        />

        <div className="admin-order-filter-tabs">
          <Link
            prefetch={false}
            href={`/admin/orders${q.q ? `?q=${encodeURIComponent(q.q)}` : ""}`}
            className={`admin-filter-pill ${!q.filter ? "active" : ""}`}
          >
            All Orders <span className="admin-filter-pill-badge">{allCount}</span>
          </Link>
          <Link
            prefetch={false}
            href={`/admin/orders?filter=needs_payment_review${q.q ? `&q=${encodeURIComponent(q.q)}` : ""}`}
            className={`admin-filter-pill ${q.filter === "needs_payment_review" ? "active" : ""}`}
          >
            ⚡ Needs Payment Review{" "}
            <span
              className={`admin-filter-pill-badge ${paymentReviewCount > 0 ? "badge-urgent" : ""}`}
            >
              {paymentReviewCount}
            </span>
          </Link>
          <Link
            prefetch={false}
            href={`/admin/orders?filter=ready_to_deliver${q.q ? `&q=${encodeURIComponent(q.q)}` : ""}`}
            className={`admin-filter-pill ${q.filter === "ready_to_deliver" ? "active" : ""}`}
          >
            🎁 Ready to Deliver{" "}
            <span
              className={`admin-filter-pill-badge ${readyToDeliverCount > 0 ? "badge-success" : ""}`}
            >
              {readyToDeliverCount}
            </span>
          </Link>
          <Link
            prefetch={false}
            href={`/admin/orders?filter=friendship${q.q ? `&q=${encodeURIComponent(q.q)}` : ""}`}
            className={`admin-filter-pill ${q.filter === "friendship" ? "active" : ""}`}
          >
            ⏳ Waiting Friendship <span className="admin-filter-pill-badge">{waitingFriendshipCount}</span>
          </Link>
          <Link
            prefetch={false}
            href={`/admin/orders?filter=completed${q.q ? `&q=${encodeURIComponent(q.q)}` : ""}`}
            className={`admin-filter-pill ${q.filter === "completed" || q.filter === "COMPLETED" ? "active" : ""}`}
          >
            ✅ Completed <span className="admin-filter-pill-badge">{completedCount}</span>
          </Link>
        </div>

        <form className="toolbar">
          <label>
            Search
            <input
              name="q"
              defaultValue={q.q}
              placeholder="Order, gaming username, seller, Telegram or phone"
            />
          </label>
          <label>
            Filter
            <select name="filter" defaultValue={q.filter ?? ""}>
              {[
                ["", "All orders"],
                ["needs_payment_review", "⚡ Needs Payment Review"],
                ["ready_to_deliver", "🎁 Ready to Deliver"],
                ["AUTO_VERIFIED_AWAITING_ADMIN", "⚡ Auto-Verified (Awaiting Admin)"],
                ["MANUAL_REVIEW", "⚠️ Manual Review Required"],
                ["today", "Today"],
                ["friendship", "Waiting friendship"],
                ["ready", "Ready for verification"],
                ["unpaid", "Unpaid"],
                ["paid", "Paid"],
                ["PROCESSING", "Processing"],
                ["completed", "Completed"],
                ["CANCELLED", "Cancelled"],
                ["refund", "Refunds"],
                ["GAME", "Games"],
                ["FORTNITE_GIFT", "Fortnite gifts"],
                ["VBUCKS_SERVICE", "V-Bucks services"],
              ].map(([v, t]) => (
                <option key={v} value={v}>
                  {t}
                </option>
              ))}
            </select>
          </label>
          <button className="button button-outline">Filter orders</button>
        </form>
        <div className="panel">
          <OrderTable orders={orders.slice((page - 1) * 25, page * 25)} />
        </div>
        <div className="pagination">
          {page > 1 && (
            <a
              href={`?page=${page - 1}&q=${encodeURIComponent(q.q ?? "")}&filter=${q.filter ?? ""}`}
            >
              ← Previous
            </a>
          )}
          <span>
            {orders.length} orders · page {page}
          </span>
          {orders.length > page * 25 && (
            <a
              href={`?page=${page + 1}&q=${encodeURIComponent(q.q ?? "")}&filter=${q.filter ?? ""}`}
            >
              Next →
            </a>
          )}
        </div>
      </>
    );
  }
  const dateString = new Intl.DateTimeFormat("en-CA", {
      timeZone: state.settings.timezone,
      year: "numeric",
      month: "2-digit",
      day: "2-digit",
    }).format(new Date()),
    today = new Date(`${dateString}T12:00:00`),
    preset = q.preset ?? "30";
  let from = subDays(today, 29),
    to = today;
  if (preset === "today") from = today;
  if (preset === "yesterday") {
    from = subDays(today, 1);
    to = from;
  }
  if (preset === "7") from = subDays(today, 6);
  if (preset === "month") from = startOfMonth(today);
  if (preset === "previous") {
    from = startOfMonth(subMonths(today, 1));
    to = endOfMonth(from);
  }
  const fromString =
      preset === "custom" && q.from ? q.from : format(from, "yyyy-MM-dd"),
    toString = preset === "custom" && q.to ? q.to : format(to, "yyyy-MM-dd"),
    stats = calculateAnalytics(
      state,
      fromString,
      toString,
      state.settings.timezone,
    ),
    max = Math.max(1, ...stats.byDay.map((d) => d.revenue));
  return (
    <>
      <AdminHeading
        title="Analytics"
        description="Revenue reflects verified payments. Refunds are counted by their completion date."
      />
      <form className="toolbar">
        <label>
          Date range
          <select name="preset" defaultValue={preset}>
            {[
              ["today", "Today"],
              ["yesterday", "Yesterday"],
              ["7", "Last 7 days"],
              ["30", "Last 30 days"],
              ["month", "This month"],
              ["previous", "Previous month"],
              ["custom", "Custom range"],
            ].map(([v, t]) => (
              <option value={v} key={v}>
                {t}
              </option>
            ))}
          </select>
        </label>
        <label>
          From
          <input type="date" name="from" defaultValue={fromString} />
        </label>
        <label>
          To
          <input type="date" name="to" defaultValue={toString} />
        </label>
        <button className="button button-outline">Apply range</button>
      </form>
      <StatCards
        items={[
          { label: "Gross revenue", value: etb(stats.revenue) },
          { label: "Order count", value: stats.orderCount },
          { label: "Average paid order", value: etb(stats.averageOrderValue) },
          { label: "Refund amount", value: etb(stats.refundAmount) },
          { label: "Net revenue", value: etb(stats.netRevenue) },
          {
            label: "Completed / cancelled",
            value: `${stats.completed} / ${stats.cancelled}`,
          },
          { label: "Refund rate", value: `${stats.refundRate.toFixed(1)}%` },
          {
            label: "Estimated profit",
            value:
              stats.estimatedProfit === null
                ? "Cost unavailable"
                : etb(stats.estimatedProfit),
          },
        ]}
      />
      <div className="panel">
        <h2>Revenue by day</h2>
        <div
          className="bar-chart"
          role="img"
          aria-label="Revenue per day; exact values in the following table"
        >
          {stats.byDay.map((d) => (
            <div key={d.date} title={`${d.date}: ${etb(d.revenue)}`}>
              <span
                style={{ height: `${Math.max(2, (d.revenue / max) * 100)}%` }}
              />
              <small>{d.date.slice(5)}</small>
            </div>
          ))}
        </div>
        <div className="table-scroll">
          <table className="responsive-admin-table">
            <thead>
              <tr>
                <th>Date</th>
                <th>Orders</th>
                <th>Verified revenue</th>
              </tr>
            </thead>
            <tbody>
              {stats.byDay.map((d) => (
                <tr key={d.date}>
                  <td>{d.date}</td>
                  <td>{d.orders}</td>
                  <td>{etb(d.revenue)}</td>
                </tr>
              ))}
            </tbody>
          </table>
        </div>
      </div>
      <div className="two-column">
        <div className="panel">
          <h2>Revenue by product type</h2>
          {Object.entries(stats.byType).map(([k, v]) => (
            <div key={k} className="source-row">
              <span>{k.replaceAll("_", " ")}</span>
              <strong>{etb(v)}</strong>
            </div>
          ))}
          <h3>Payment methods used</h3>
          {stats.paymentMethods.map(([k, v]) => (
            <div key={k} className="source-row">
              <span>
                {state.paymentMethods.find((p) => p.id === k)?.name ?? k}
              </span>
              <strong>
                {v.count} · {etb(v.revenue)}
              </strong>
            </div>
          ))}
        </div>
        <div className="panel">
          <h2>Top products</h2>
          {stats.topProducts.slice(0, 10).map(([k, v]) => (
            <div className="source-row" key={k}>
              <span>
                {k}
                <small>{v.count} paid orders</small>
              </span>
              <strong>{etb(v.revenue)}</strong>
            </div>
          ))}
        </div>
      </div>
    </>
  );
}
