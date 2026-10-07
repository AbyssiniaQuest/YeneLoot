import { SavedFriendshipsAdmin } from "@/components/saved-friendships-admin";
import { EpicAccountsAdmin } from "@/components/epic-admin";
import { orderMatchesSearch } from "@/lib/epic-workflow";
import {
  LEGACY_STAGE_FILTERS,
  ORDER_STAGES,
  orderStage,
  type OrderStage,
} from "@/lib/order-stage";
import Link from "next/link";
import { notFound } from "next/navigation";
import { subDays, startOfMonth, endOfMonth, subMonths, format } from "date-fns";
import { currentAdmin } from "@/server/auth";
import { readOperationalState as readState, serviceClient, supabaseConfigured } from "@/server/repository";
import { hasPermission, type Permission } from "@/lib/permissions";
import { calculateAnalytics } from "@/lib/business";
import { redactStateForClient, scrubCredentialJson } from "@/lib/epic-accounts";
import { etb } from "@/lib/utils";
import { openVerificationFor } from "@/lib/today";
import { settingsHubLinks } from "@/lib/admin-nav";
import type { Game } from "@/lib/types";
import { alertGameIds, inBatches } from "@/lib/price-alerts";
import {
  CatalogAdmin,
  ADMIN_PAGE_SIZE,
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
  // Bot credentials (and `notes`, which holds them) never reach a component
  // that could serialize them to the browser. This is also a copy, so the
  // page edits below never touch the repository's shared cached state.
  const state = redactStateForClient(await readState());
  const page=Math.max(1,Math.floor(Number(q.page))||1);
  let catalogTotal:number|undefined;
  if(supabaseConfigured() && (section==="catalog" || section==="pricing")) {
   let query=serviceClient().from("games").select("data",{count:"exact"}).order("id").range((page-1)*ADMIN_PAGE_SIZE,page*ADMIN_PAGE_SIZE-1);
   if(q.q) query=query.ilike("data->>title","%"+q.q.replace(/[%_]/g,"").slice(0,100)+"%");
   const result=await query;
   if(result.error) throw new Error("Admin catalog temporarily unavailable");
   state.games=(result.data??[]).map(row=>row.data);catalogTotal=result.count??0;
   if(section==="pricing") {
    // Only the alerts this page shows (UNREVIEWED) need their game. Asking for
    // every game that ever had a price change (hundreds, mostly auto-applied)
    // built a request URL too long for the database and broke the page. The
    // lookup is also split into small batches so it can never grow that large.
    const ids=alertGameIds(state.priceChanges);
    if(ids.length){
      const found:Game[]=[];
      for(const batch of inBatches(ids)){
        const alerts=await serviceClient().from("games").select("data").in("id",batch);
        if(alerts.error)throw new Error("Price alerts unavailable");
        found.push(...(alerts.data??[]).map(r=>r.data as Game));
      }
      state.games=[...new Map([...state.games,...found].map(g=>[g.id,g])).values()];
    }
   }
  }
  let attention: Game[] | undefined;
  if (supabaseConfigured() && section === "catalog") {
    const ids = [
      ...new Set(
        state.priceChanges
          .filter((p) => p.reviewStatus === "UNREVIEWED")
          .map((p) => p.gameId),
      ),
    ].slice(0, ADMIN_PAGE_SIZE);
    attention = [];
    if (ids.length) {
      const alerts = await serviceClient().from("games").select("data").in("id", ids);
      if (alerts.error) throw new Error("Price alerts unavailable");
      attention = (alerts.data ?? []).map((r) => r.data);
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
        attention={attention}
      />
    );
  if (section === "epic-accounts")
    return (
      <EpicAccountsAdmin
        state={state}
        canManageBots={hasPermission(admin.role, "bots")}
      />
    );
  if (section === "pricing") return <PricingAdmin state={state} />;
  if (section === "fortnite")
    return <FortniteAdmin state={state} query={q.q} page={page} nowMs={Date.now()} />;
  if (section === "content") return <ContentAdmin state={state} />;
  if (section === "settings")
    return (
      <SettingsAdmin
        state={state}
        section={q.section}
        moreLinks={settingsHubLinks(admin.role)}
      />
    );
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
                            {
                              // Older entries may hold bot credentials.
                              before:
                                a.entityType === "sellerAccounts"
                                  ? scrubCredentialJson(a.beforeJson)
                                  : a.beforeJson,
                              after:
                                a.entityType === "sellerAccounts"
                                  ? scrubCredentialJson(a.afterJson)
                                  : a.afterJson,
                            },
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
    const now = new Date();
    const today = new Intl.DateTimeFormat("en-CA", {
      timeZone: state.settings.timezone,
      year: "numeric",
      month: "2-digit",
      day: "2-digit",
    }).format(now);

    // Every stage comes from one rule (orderStage), the same one the Overview
    // queue uses, so the numbers here always match it.
    const stageById = new Map(
      state.orders.map((o) => [o.id, orderStage(state, o, now)]),
    );
    const stageTitle = Object.fromEntries(
      ORDER_STAGES.map((st) => [st.id, st.title]),
    );
    const counts = Object.fromEntries(
      ORDER_STAGES.map((st) => [
        st.id,
        state.orders.filter((o) => stageById.get(o.id) === st.id).length,
      ]),
    ) as Record<OrderStage, number>;
    const stage = (
      ORDER_STAGES.some((st) => st.id === q.stage)
        ? q.stage
        : q.filter
          ? LEGACY_STAGE_FILTERS[q.filter]
          : undefined
    ) as OrderStage | undefined;
    // Other ways to narrow the list, kept under "More filters".
    const more =
      q.filter && !LEGACY_STAGE_FILTERS[q.filter] ? q.filter : "";
    const moreMatch = (o: (typeof state.orders)[number]) =>
      !more ||
      (more === "today" && o.createdAt.startsWith(today)) ||
      (more === "ready" &&
        o.estimatedEligibilityAt &&
        !o.friendshipVerifiedAt &&
        Date.parse(o.estimatedEligibilityAt) <= now.getTime()) ||
      (more === "unpaid" &&
        ["NOT_SUBMITTED", "PENDING", "REJECTED"].includes(o.paymentStatus)) ||
      (more === "paid" && o.paymentStatus === "VERIFIED") ||
      (more === "refund" && o.refundStatus !== "NONE") ||
      more === o.status ||
      more === o.orderType;

    const stuckFriendships = state.orders.filter(
      (o) =>
        stageById.get(o.id) === "waiting" &&
        o.estimatedEligibilityAt &&
        !o.friendshipVerifiedAt &&
        Date.parse(o.estimatedEligibilityAt) <= now.getTime(),
    );
    const orders = state.orders
      .filter((o) => !q.q || orderMatchesSearch(state, o, q.q))
      .filter((o) => !stage || stageById.get(o.id) === stage)
      .filter(moreMatch)
      .sort((a, b) => b.createdAt.localeCompare(a.createdAt));
    const page = Math.max(1, Number(q.page) || 1);
    const link = (extra: Record<string, string>) => {
      const params = new URLSearchParams();
      if (q.q) params.set("q", q.q);
      for (const [k, v] of Object.entries(extra)) if (v) params.set(k, v);
      const text = params.toString();
      return `/admin/orders${text ? `?${text}` : ""}`;
    };
    const pageLink = (n: number) =>
      link({ stage: stage ?? "", filter: more, page: String(n) });
    return (
      <>
        <AdminHeading
          title="Orders"
          description="Every purchase, grouped by what needs to happen next."
        />

        <nav className="admin-order-filter-tabs" aria-label="Order stages">
          <Link
            prefetch={false}
            href={link({})}
            className={`admin-filter-pill ${!stage && !more ? "active" : ""}`}
          >
            All <span className="admin-filter-pill-badge">{state.orders.length}</span>
          </Link>
          {ORDER_STAGES.map((st) => (
            <Link
              key={st.id}
              prefetch={false}
              href={link({ stage: st.id })}
              title={st.hint}
              className={`admin-filter-pill ${stage === st.id ? "active" : ""}`}
            >
              {st.title}{" "}
              <span
                className={`admin-filter-pill-badge ${
                  counts[st.id] > 0 && (st.id === "payment" || st.id === "problem")
                    ? "badge-urgent"
                    : counts[st.id] > 0 && st.id === "ready"
                      ? "badge-success"
                      : ""
                }`}
              >
                {counts[st.id]}
              </span>
            </Link>
          ))}
        </nav>

        <form className="toolbar order-search-form">
          {stage && <input type="hidden" name="stage" value={stage} />}
          <label>
            Search
            <input
              name="q"
              defaultValue={q.q}
              placeholder="Order number, Epic name or product"
            />
          </label>
          <button className="button button-outline">Search</button>
          <details className="order-more-filters" open={Boolean(more)}>
            <summary>More filters</summary>
            <label>
              Narrow by
              <select name="filter" defaultValue={more}>
                {[
                  ["", "No extra filter"],
                  ["today", "Placed today"],
                  ["unpaid", "Unpaid"],
                  ["paid", "Paid"],
                  ["refund", "Has a refund"],
                  ["CANCELLED", "Cancelled"],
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
          </details>
        </form>
        {stage === "waiting" && (
          <section className="panel waiting-exceptions" aria-label="Friendship exceptions">
            {stuckFriendships.length > 0 ? (
              <>
                <strong>
                  {stuckFriendships.length} friendship
                  {stuckFriendships.length === 1 ? "" : "s"} Epic could not
                  confirm
                </strong>
                <p>
                  The wait is over but Epic has not shown these as friends. Open
                  the order to verify by hand.
                </p>
                {stuckFriendships.slice(0, 5).map((o) => (
                  <Link
                    key={o.id}
                    prefetch={false}
                    className="text-link"
                    href={`/admin/orders/${o.id}`}
                  >
                    #{o.orderNumber} · {o.epicUsername} →
                  </Link>
                ))}
              </>
            ) : (
              <p>Nothing stuck. Friendships confirm themselves when Epic shows them.</p>
            )}
            <Link prefetch={false} className="text-link" href="/admin/friendships">
              Saved friendships of returning customers →
            </Link>
          </section>
        )}
        <div className="panel">
          <OrderTable
            paymentReviews={(() => {
              // Approve or reject right in the "Check payment" rows: one payment
              // record per cart, shown on its first order.
              const found: Record<string, { id: string; status: string; reference: string; amount: number; sender: string | null }> = {};
              if (!hasPermission(admin.role, "payments")) return found;
              const used = new Set<string>();
              for (const o of orders.slice((page - 1) * 25, page * 25)) {
                if (stageById.get(o.id) !== "payment") continue;
                const v = openVerificationFor(state, o);
                if (!v || used.has(v.id)) continue;
                used.add(v.id);
                found[o.id] = {
                  id: v.id,
                  status: v.status,
                  reference: v.transactionReference,
                  amount: v.expectedAmountEtb,
                  sender: v.senderName ?? null,
                };
              }
              return found;
            })()}
            orders={orders.slice((page - 1) * 25, page * 25)}
            stages={Object.fromEntries(
              orders.map((o) => [o.id, stageTitle[stageById.get(o.id)!]]),
            )}
            stageIds={Object.fromEntries(
              orders.map((o) => [o.id, stageById.get(o.id)!]),
            )}
          />
        </div>
        <div className="pagination">
          {page > 1 && <a href={pageLink(page - 1)}>← Previous</a>}
          <span>
            {orders.length} orders · page {page}
          </span>
          {orders.length > page * 25 && (
            <a href={pageLink(page + 1)}>Next →</a>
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
