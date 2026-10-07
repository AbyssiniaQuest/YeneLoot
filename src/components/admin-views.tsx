import { CopyableValue } from "./copyable-value";
import { EpicAccountsAdmin } from "./epic-admin";
import {
  epicSettings,
  identityDefaults,
  requirementDefaults,
} from "@/lib/epic-defaults";
import Link from "next/link";
import {
  ArrowUpRight,
  ShoppingBag,
  AlertTriangle,
  BadgeDollarSign,
  Clock,
} from "lucide-react";
import type { State, Order, Game } from "@/lib/types";
import { calculateAnalytics, friendshipLabel } from "@/lib/business";
import { calculateGameEtbPrice, overlappingRules } from "@/lib/pricing";
import { epicCardRule, epicCardValues } from "@/lib/epic-pricing";
import { etb, usd, label } from "@/lib/utils";
import type { OrderStage } from "@/lib/order-stage";
import { PaymentQuickReview } from "./portal-admin";
import {
  paymentTone,
  stageTone,
  doneLabel,
  deliveredWithoutVerifiedPayment,
} from "@/lib/order-badges";
import {
  EntityEditor,
  DeleteRecord,
  ActionButton,
  EpicPricingCard,
  ExchangeRateEditor,
  PriceTester,
  SettingsForm,
  StaffInvite,
} from "./admin-forms";
import { base, defaultRule, createSeed } from "@/lib/seed";
import { BulkCatalogForm } from "./bulk-catalog";
export function AdminHeading({
  title,
  description,
  action,
}: {
  title: string;
  description: string;
  action?: React.ReactNode;
}) {
  return (
    <div className="admin-heading">
      <div>
        <span className="eyebrow">YENELOOT / OPERATIONS</span>
        <h1>{title}</h1>
        <p>{description}</p>
      </div>
      {action}
    </div>
  );
}
export function StatCards({
  items,
}: {
  items: { label: string; value: string | number; note?: string }[];
}) {
  return (
    <div className="stat-grid">
      {items.map((s, i) => {
        const Icon = [ShoppingBag, BadgeDollarSign, Clock, AlertTriangle][
          i % 4
        ];
        return (
          <div className="stat-card" key={s.label}>
            <div>
              <span>{s.label}</span>
              <Icon size={18} />
            </div>
            <strong>{s.value}</strong>
            {s.note && <small>{s.note}</small>}
          </div>
        );
      })}
    </div>
  );
}
export function getOrderQueueIndicator(o: Order): {
  color: "gray" | "blue" | "yellow" | "green" | "red";
  text: string;
} {
  if (o.status === "CANCELLED" || o.status === "FAILED" || o.paymentStatus === "REJECTED") {
    return {
      color: "red",
      text: o.status === "CANCELLED" ? "CANCELLED" : o.paymentStatus === "REJECTED" ? "REJECTED" : "FAILED",
    };
  }
  if (
    o.status === "PAID" ||
    o.status === "COMPLETED" ||
    o.paymentStatus === "VERIFIED" ||
    o.fulfillmentStatus === "DELIVERED"
  ) {
    return {
      color: "green",
      text: o.status === "COMPLETED" ? "COMPLETED" : "APPROVED",
    };
  }
  if (o.status === "MANUAL_REVIEW" || o.paymentStatus === "MANUAL_REVIEW") {
    return {
      color: "yellow",
      text: "MANUAL REVIEW",
    };
  }
  if (
    o.status === "READY_FOR_VERIFICATION" ||
    o.status === "AUTO_VERIFIED_AWAITING_ADMIN" ||
    o.paymentStatus === "AUTO_VERIFIED_AWAITING_ADMIN"
  ) {
    return { color: "yellow", text: "AWAITING ADMIN REVIEW" };
  }
  if (o.paymentStatus === "PENDING") {
    return { color: "blue", text: "VERIFYING" };
  }
  return { color: "gray", text: "PENDING" };
}

export function OrderTable({
  orders,
  stages,
  stageIds,
  paymentReviews,
}: {
  orders: Order[];
  /** order id -> stage title; shown instead of the raw order status. */
  stages?: Record<string, string>;
  /** order id -> stage id; colours the Stage badge by what happens next. */
  stageIds?: Record<string, OrderStage>;
  /** order id -> the payment record to approve or reject right in the row. */
  paymentReviews?: Record<
    string,
    {
      id: string;
      status: string;
      reference: string;
      amount: number;
      sender: string | null;
    }
  >;
}) {
  return (
    <div className="table-scroll">
      <table className="responsive-admin-table order-table">
        <thead>
          <tr>
            <th>Order / date</th>
            <th>Customer</th>
            <th>Product</th>
            <th>Total</th>
            <th>{stages ? "Stage" : "Order status"}</th>
            <th>Payment</th>
            <th>Fulfillment</th>
            <th>Friendship</th>
          </tr>
        </thead>
        <tbody>
          {orders.map((o) => {
            const indicator = getOrderQueueIndicator(o);
            return (
              <tr key={o.id}>
                <td>
                  <Link prefetch={false} className="table-link" href={`/admin/orders/${o.id}`}>
                    {o.orderNumber}
                  </Link>
                  <small>{new Date(o.createdAt).toLocaleDateString("en")}</small>
                </td>
                <td>
                  {o.epicUsername}
                  {o.supportTelegramUsernameSnapshot && (
                    <small>
                      Support @
                      {o.supportTelegramUsernameSnapshot.replace(/^@/, "")}
                    </small>
                  )}
                </td>
                <td>
                  {o.productTitleSnapshot}
                  <small>{label(o.orderType)}</small>
                </td>
                <td className="nowrap">{etb(o.etbTotal)}</td>
                <td>
                  <span
                    className={`status-badge status-badge-${
                      stageIds?.[o.id]
                        ? stageTone(stageIds[o.id], o)
                        : indicator.color
                    }`}
                  >
                    {stageIds?.[o.id] === "done"
                      ? doneLabel(o)
                      : (stages?.[o.id] ?? label(o.status))}
                  </span>
                </td>
                <td>
                  <span
                    className={`status-badge status-badge-${paymentTone(o.paymentStatus)}`}
                  >
                    {label(o.paymentStatus)}
                  </span>
                  {paymentReviews?.[o.id] && (
                    <div className="table-payment-review">
                      <PaymentQuickReview
                        verificationId={paymentReviews[o.id].id}
                        status={paymentReviews[o.id].status}
                        reference={paymentReviews[o.id].reference}
                        amount={paymentReviews[o.id].amount}
                        sender={paymentReviews[o.id].sender}
                        source="the Orders list"
                      />
                    </div>
                  )}
                  {deliveredWithoutVerifiedPayment(o) && (
                    <small
                      className="payment-unverified-note"
                      title="This order was delivered, but its payment was never marked verified. Check it in Payments."
                    >
                      ⚠ Delivered, payment not verified
                    </small>
                  )}
                  {(o.status === "MANUAL_REVIEW" || o.paymentStatus === "MANUAL_REVIEW") && o.failureReason && (
                    <small style={{ display: "block", color: "var(--color-danger, #ef4444)", marginTop: "3px", fontSize: "0.75rem" }}>
                      {o.failureReason}
                    </small>
                  )}
                </td>
                <td>{label(o.fulfillmentStatus)}</td>
                <td>
                  {friendshipLabel(
                    o.estimatedEligibilityAt,
                    o.friendshipVerifiedAt,
                  )}
                </td>
              </tr>
            );
          })}
        </tbody>
      </table>
      {!orders.length && (
        <div className="empty-state">
          <h3>No orders found</h3>
          <p>Orders appear here when a customer completes guest checkout.</p>
        </div>
      )}
    </div>
  );
}
export function Dashboard({ state: s }: { state: State }) {
  const today = new Intl.DateTimeFormat("en-CA", {
      timeZone: s.settings.timezone,
      year: "numeric",
      month: "2-digit",
      day: "2-digit",
    }).format(new Date()),
    stats = calculateAnalytics(s),
    daily = calculateAnalytics(s, today, today, s.settings.timezone),
    monthly = calculateAnalytics(
      s,
      today.slice(0, 7) + "-01",
      today,
      s.settings.timezone,
    ),
    ready = s.orders.filter(
      (o) =>
        o.estimatedEligibilityAt &&
        !o.friendshipVerifiedAt &&
        Date.parse(o.estimatedEligibilityAt) <= new Date().getTime() &&
        !["COMPLETED", "CANCELLED", "REFUNDED"].includes(o.status),
    );
  return (
    <>
      <AdminHeading
        title="Your store, at a glance."
        description="Track orders, check the queue, and keep players moving."
        action={
          <Link prefetch={false} className="button button-outline" href="/admin/analytics">
            View analytics <ArrowUpRight size={16} />
          </Link>
        }
      />
      <StatCards
        items={[
          { label: "Orders today", value: daily.orderCount },
          {
            label: "Revenue today",
            value: etb(daily.revenue),
            note: "Verified payments",
          },
          { label: "Revenue this month", value: etb(monthly.revenue) },
          {
            label: "Pending payments",
            value: s.orders.filter((o) =>
              ["NOT_SUBMITTED", "PENDING"].includes(o.paymentStatus),
            ).length,
          },
        ]}
      />
      <div className="dashboard-grid">
        <section className="panel">
          <div className="section-heading">
            <h2>Recent orders</h2>
            <Link prefetch={false} className="text-link" href="/admin/orders">
              All orders ↗
            </Link>
          </div>
          <OrderTable
            orders={[...s.orders]
              .sort((a, b) => b.createdAt.localeCompare(a.createdAt))
              .slice(0, 6)}
          />
        </section>
        <section className="panel queue-panel">
          <h2>Needs attention</h2>
          {[
            [
              "Waiting for friendship",
              s.orders.filter((o) => o.status === "WAITING_FOR_FRIENDSHIP")
                .length,
              "/admin/orders?filter=friendship",
            ],
            [
              "Ready for verification",
              ready.length,
              "/admin/orders?filter=ready",
            ],
            [
              "Processing",
              s.orders.filter((o) => o.status === "PROCESSING").length,
              "/admin/orders?filter=PROCESSING",
            ],
            [
              "Unresolved price alerts",
              s.priceChanges.filter((p) => p.reviewStatus === "UNREVIEWED")
                .length,
              "/admin/pricing",
            ],
            [
              "Completed orders",
              stats.completed,
              "/admin/orders?filter=COMPLETED",
            ],
            [
              "Refund amount",
              etb(stats.refundAmount),
              "/admin/orders?filter=refund",
            ],
          ].map(([name, count, href]) => (
            <Link prefetch={false} href={String(href)} key={name}>
              <span>{name}</span>
              <strong>{count}</strong>
            </Link>
          ))}
        </section>
      </div>
      <div className="two-column">
        <div className="panel">
          <h2>Provider health</h2>
          <div className="source-row">
            <span>Catalog</span>
            <span className="status-badge">
              {s.syncJobs.at(-1)?.status ?? "MOCK · Not synced"}
            </span>
          </div>
          <div className="source-row">
            <span>Fortnite shop</span>
            <span className="status-badge">{s.shopHealth.status}</span>
          </div>
          <p className="help-text">{s.shopHealth.error}</p>
        </div>
        <div className="panel">
          <h2>Seller gift activity · last 24 hours</h2>
          {s.sellerAccounts.filter((a) => !a.isDeleted).map((a) => {
            const count = s.giftFulfillments.filter(
              (g) =>
                g.sellerAccountId === a.id &&
                Date.parse(g.giftedAt) > new Date().getTime() - 86400000,
            ).length;
            return (
              <div className="source-row" key={a.id}>
                <CopyableValue
                  value={a.displayName}
                  label="Epic username"
                  epic
                />
                <strong>
                  {count} gifts{" "}
                  {count >= s.settings.giftLimitWarningThreshold
                    ? "· High usage"
                    : ""}
                </strong>
              </div>
            );
          })}
          <p className="help-text">
            Usage warnings are operational estimates. Check Epic’s current
            limits manually.
          </p>
        </div>
      </div>
    </>
  );
}
export const ADMIN_PAGE_SIZE = 25;
const HEALTHY_SYNC = ["OK", "EGDATA", "EGDATA_LIGHTWEIGHT", "MOCK"];
export function CatalogAdmin({
  state: s,
  query = "",
  page = 1,
  total,
  attention: attentionProp,
}: {
  state: State;
  query?: string;
  page?: number;
  total?: number;
  attention?: Game[];
}) {
  const all = s.games.filter((g) =>
      g.title.toLowerCase().includes(query.toLowerCase()),
    ),
    games =
      total === undefined
        ? all.slice((page - 1) * ADMIN_PAGE_SIZE, page * ADMIN_PAGE_SIZE)
        : s.games;
  const alertIds = new Set(
    s.priceChanges
      .filter((a) => a.reviewStatus === "UNREVIEWED")
      .map((a) => a.gameId),
  );
  // Problem items come first: an unreviewed price change or a failed sync.
  const attention = (
    attentionProp ??
    s.games.filter(
      (g) => alertIds.has(g.id) || !HEALTHY_SYNC.includes(g.syncStatus),
    )
  ).slice(0, ADMIN_PAGE_SIZE);
  return (
    <>
      <AdminHeading
        title="Game catalog"
        description="Control visibility, source pricing, and your individual selling prices. Provider controls below preserve products and order history when disabled."
        action={
          <div className="button-row">
            <ActionButton
              url="/api/admin/sync"
              payload={{ type: "catalog" }}
              success="Catalog sync started; see sync history for progress"
            >
              Sync catalog
            </ActionButton>
            <EntityEditor
              collection="games"
              create
              record={{
                ...createSeed().games[0],
                title: "New game",
                slug: "new-game",
                externalId: "new-game",
                isFeatured: false,
                isTopSeller: false,
                isApproved: false,
                coverImage: "",
                heroImage: "",
                screenshots: [],
                requirements: [],
                manualEtbPrice: null,
              }}
              title="game"
            />
          </div>
        }
      />
      {page === 1 && !query && attention.length > 0 && (
        <section className="panel attention-panel" aria-label="Games that need attention">
          <h2>Needs attention · {attention.length}</h2>
          <p className="help-text">
            Price changes to review or syncs that did not finish.
          </p>
          {attention.map((g) => (
            <div className="record-row" key={g.id}>
              <span>
                <strong>{g.title}</strong>
                <small>
                  {alertIds.has(g.id)
                    ? "Price change to review"
                    : `Sync: ${g.syncStatus}`}
                </small>
              </span>
              <div className="button-row">
                <EntityEditor collection="games" record={g} title={g.title} />
                <ActionButton
                  url="/api/admin/sync"
                  payload={{ type: "catalog", gameId: g.id }}
                  success="Game synced"
                >
                  Sync
                </ActionButton>
              </div>
            </div>
          ))}
        </section>
      )}
      <details className="panel fold-card">
        <summary>Catalog providers and sync tools</summary>
      <RecordList
        collection="platforms"
        title="Catalog providers"
        allowDelete={false}
        records={s.platforms.map((p) => ({
          groupName: "PC",
          adapter: p.code.toUpperCase() === "EPIC" ? "epic" : "manual",
          priceTtlSeconds: 900,
          detailTtlSeconds: 86400,
          sortOrder: 0,
          ...p,
        }))}
        template={{
          code: "NEW_PROVIDER",
          name: "New provider",
          groupName: "PC",
          adapter: "manual",
          isEnabled: false,
          priceTtlSeconds: 900,
          detailTtlSeconds: 86400,
          sortOrder: 50,
        }}
      />
      <p className="help-text">
        Disabling a provider hides its products and cancels queued syncs.
        Existing orders remain accessible. Price cache time is in seconds;
        checkout always verifies live prices. Manual providers require a fixed
        merchant price.
      </p>
      <div className="button-row">
        {s.platforms
          .filter(
            (p) =>
              p.isEnabled &&
              (p.adapter === "epic" || p.code.toUpperCase() === "EPIC"),
          )
          .map((p) => (
            <ActionButton
              key={p.id}
              url="/api/admin/sync"
              payload={{ type: "catalog", providerId: p.id }}
              success="Full catalog sync queued"
              disabled={s.syncJobs.some((job) =>
                job.providerId === p.id &&
                job.mode === "FULL" &&
                ["QUEUED", "RUNNING"].includes(job.status),
              )}
            >
              Full Catalog Sync — {p.name}
            </ActionButton>
          ))}
      </div>
      </details>
      <form className="toolbar sticky-search">
        <label>
          Find a game
          <input name="q" defaultValue={query} placeholder="Search catalog" />
        </label>
        <button className="button button-outline">Search</button>
        <span className="muted">
          {total ?? all.length} imported · {s.settings.catalogMode}
        </span>
      </form>
      <BulkCatalogForm>
        <div className="table-scroll">
          <table className="responsive-admin-table compact-phone-table">
            <thead>
              <tr>
                <th>Select</th>
                <th>Game / platform</th>
                <th>Source USD</th>
                <th>Automatic ETB</th>
                <th>Manual / effective</th>
                <th>Rule</th>
                <th>Visibility</th>
                <th>Sync / warning</th>
                <th>Actions</th>
              </tr>
            </thead>
            <tbody>
              {games.map((g) => {
                const price = calculateGameEtbPrice(
                    g,
                    s.pricingRules,
                    s.settings,
                  ),
                  automatic = calculateGameEtbPrice(
                    { ...g, manualEtbPrice: null },
                    s.pricingRules,
                    s.settings,
                  );
                return (
                  <tr key={g.id}>
                    <td>
                      <label className="select-hit">
                        <input
                          type="checkbox"
                          name="selected"
                          value={g.id}
                          aria-label={`Select ${g.title}`}
                        />
                      </label>
                    </td>
                    <td>
                      <strong>{g.title}</strong>
                      <small>
                        {g.platformId} · {g.externalId}
                      </small>
                    </td>
                    <td>
                      {usd(price.source)}
                      <small>{g.discountPercent}% source discount</small>
                    </td>
                    <td>{etb(automatic.final)}</td>
                    <td>
                      {g.manualEtbPrice === null
                        ? "Automatic"
                        : etb(g.manualEtbPrice)}
                      <small>Final: {etb(price.final)}</small>
                    </td>
                    <td>{price.ruleName}</td>
                    <td>
                      <span className="status-badge">
                        {g.isVisible ? "Visible" : "Hidden"}
                      </span>
                      <small>
                        {g.isApproved ? "Approved" : "Not approved"} ·{" "}
                        {g.isFeatured ? "Featured" : ""}
                        {price.source === 0 ? "Free · always hidden" : ""}
                      </small>
                    </td>
                    <td>
                      {g.syncStatus}
                      {s.priceChanges.some(
                        (a) =>
                          a.gameId === g.id && a.reviewStatus === "UNREVIEWED",
                      ) && <small className="warning-text">Price alert</small>}
                    </td>
                    <td>
                      <div className="button-row">
                        <EntityEditor
                          collection="games"
                          record={g}
                          title={g.title}
                        />
                        <ActionButton
                          url="/api/admin/sync"
                          payload={{ type: "catalog", gameId: g.id }}
                          success="Game synced"
                        >
                          Sync
                        </ActionButton>
                      </div>
                    </td>
                  </tr>
                );
              })}
            </tbody>
          </table>
        </div>
      </BulkCatalogForm>
      <div className="pagination">
        {page > 1 && (
          <Link prefetch={false}
            href={`/admin/catalog?page=${page - 1}&q=${encodeURIComponent(query)}`}
          >
            ← Previous
          </Link>
        )}
        <span>Page {page}</span>
        {(total ?? all.length) > page * ADMIN_PAGE_SIZE && (
          <Link prefetch={false}
            href={`/admin/catalog?page=${page + 1}&q=${encodeURIComponent(query)}`}
          >
            Next →
          </Link>
        )}
      </div>
      <details className="panel fold-card">
        <summary>Synchronization history</summary>
        <h2>Synchronization history</h2>
        <p className="help-text">Full catalog sync runs only when an admin starts it. Reload this page to see progress; completed batches remain saved if the provider fails.</p>
        <Link prefetch={false} className="button button-outline" href="/admin/catalog">Refresh sync status</Link>
        {s.syncJobs.length ? (
          <div className="table-scroll">
            <table className="responsive-admin-table">
              <thead>
                <tr>
                  <th>Started</th>
                  <th>Status</th>
                  <th>Processed</th>
                  <th>Pages / received</th>
                  <th>Created / updated</th>
                  <th>Skipped / failed</th>
                  <th>Price changes</th>
                  <th>Errors</th>
                </tr>
              </thead>
              <tbody>
                {[...s.syncJobs]
                  .reverse()
                  .slice(0, 20)
                  .map((j) => (
                    <tr key={j.id}>
                      <td>{new Date(j.startedAt).toLocaleString()}</td>
                      <td>{j.status}</td>
                      <td>{j.itemsProcessed}</td>
                      <td>{j.pagesFetched ?? 0} / {j.offersReceived ?? j.itemsProcessed}{j.sourceTotal ? ` of ${j.sourceTotal}` : ""}</td>
                      <td>
                        {j.itemsCreated} / {j.itemsUpdated}
                      </td>
                      <td>{j.duplicatesSkipped ?? 0} / {j.failedProducts ?? 0}</td>
                      <td>{j.priceChangesFound}</td>
                      <td>
                        {j.errorCount}
                        <small>{j.error}</small>
                      </td>
                    </tr>
                  ))}
              </tbody>
            </table>
          </div>
        ) : (
          <p>No sync jobs yet. Run a catalog sync to check the provider.</p>
        )}
      </details>
    </>
  );
}
export function PricingAdmin({ state: s }: { state: State }) {
  const overlaps = overlappingRules(s.pricingRules),
    card = epicCardRule(s.pricingRules),
    cardOn = Boolean(card?.isEnabled);
  return (
    <>
      <AdminHeading
        title="Pricing, on your terms."
        description="Epic games: what the game costs you + your profit, rounded. A manual price on a single game always wins."
      />
      <ExchangeRateEditor
        key={s.settings.usdToEtbRate}
        rate={s.settings.usdToEtbRate}
      />
      <section className="panel">
        <h2>Epic games pricing</h2>
        <EpicPricingCard
          key={card?.updatedAt ?? "new"}
          saved={Boolean(card)}
          initial={epicCardValues(card)}
        />
      </section>
      <PriceTester games={s.games.slice(0, 20).map((g) => ({ id: g.id, title: g.title }))} />
      <details className="panel advanced-pricing">
        <summary>
          <strong>Advanced: price bands and special rules</strong>
        </summary>
        <p className="help-text">
          The older rules. Epic games use them only while Epic games pricing
          above is not saved or is switched off. Higher priority wins within the
          same rule level; ties use the rule ID.
        </p>
        <div className="button-row">
          <EntityEditor
            create
            collection="pricingRules"
            record={{
              ...defaultRule,
              name: "New rule",
              minimumUsd: 0.01,
              maximumUsd: 10,
            }}
            title="pricing rule"
          />
        </div>
      {overlaps.length > 0 && (
        <div className="notice warning-text">
          <div>
            <strong>Potential overlapping rules</strong>
            {overlaps.map(([a, b]) => (
              <p key={a.id + b.id}>
                {a.name} overlaps {b.name}. Priority resolves the match.
              </p>
            ))}
          </div>
        </div>
      )}
      <div className="rule-list">
        {[...s.pricingRules]
          .sort((a, b) => b.priority - a.priority)
          .map((r) => (
            <div className="panel rule-card" key={r.id}>
              <div>
                <span className="eyebrow">
                  PRIORITY {r.priority} · {r.pricingMethod}
                </span>
                <h3>{r.name}</h3>
                <p>{r.description}</p>
                {cardOn && r.id !== card?.id && !r.gameId && !r.platformId && (
                  <p className="help-text">
                    Not used for Epic games while Epic games pricing is on.
                  </p>
                )}
                <span className="status-badge">
                  {r.isEnabled ? "Enabled" : "Disabled"} · {r.roundingMode}{" "}
                  {r.roundingIncrement} ETB
                </span>
              </div>
              <div className="button-row">
                <EntityEditor
                  collection="pricingRules"
                  record={r}
                  title={r.name}
                />
                <EntityEditor
                  duplicate
                  collection="pricingRules"
                  record={{ ...r, name: `${r.name} copy` }}
                  title={r.name}
                />
                <ActionButton
                  url="/api/admin/entities"
                  payload={{
                    collection: "pricingRules",
                    action: "save",
                    value: { ...r, isEnabled: !r.isEnabled },
                  }}
                >
                  {r.isEnabled ? "Disable" : "Enable"}
                </ActionButton>
                <DeleteRecord collection="pricingRules" id={r.id} />
              </div>
            </div>
          ))}
      </div>
      </details>
      <section className="panel">
        <h2>Source price alerts</h2>
        {s.priceChanges
          .filter((a) => a.reviewStatus === "UNREVIEWED")
          .map((a) => {
            const game = s.games.find((g) => g.id === a.gameId);
            return (
              <div className="alert-row" key={a.id}>
                <div>
                  <h3>{game?.title}</h3>
                  <p>
                    Source {usd(a.oldOriginalUsd)} → {usd(a.newOriginalUsd)} ·
                    sale {a.oldSaleUsd === null ? "none" : usd(a.oldSaleUsd)} →{" "}
                    {a.newSaleUsd === null ? "none" : usd(a.newSaleUsd)}
                  </p>
                  <p>
                    Current manual price:{" "}
                    {game?.manualEtbPrice ? etb(game.manualEtbPrice) : "None"}
                  </p>
                </div>
                <div className="button-row">
                  {["KEEP_MANUAL", "REMOVE_OVERRIDE", "DISMISSED"].map(
                    (resolution) => (
                      <ActionButton
                        key={resolution}
                        url="/api/admin/entities"
                        payload={{
                          collection: "priceChanges",
                          action: "review-alert",
                          value: { id: a.id, resolution },
                        }}
                      >
                        {label(resolution)}
                      </ActionButton>
                    ),
                  )}
                  {game && (
                    <EntityEditor
                      collection="games"
                      record={game}
                      title="manual price"
                    />
                  )}
                </div>
              </div>
            );
          })}
        {!s.priceChanges.some((a) => a.reviewStatus === "UNREVIEWED") && (
          <p>All price alerts have been reviewed.</p>
        )}
      </section>
    </>
  );
}
export function RecordList({
  collection,
  title,
  records,
  template,
  allowDelete = true,
}: {
  collection: string;
  title: string;
  records: object[];
  template: object;
  allowDelete?: boolean;
}) {
  return (
    <section className="panel">
      <div className="section-heading">
        <h2>{title}</h2>
        <EntityEditor
          collection={collection}
          create
          record={template}
          title={title.toLowerCase()}
        />
      </div>
      <div className="record-list">
        {records.map((record, i) => {
          const r = record as Record<string, unknown>;
          return (
            <div className="record-row" key={String(r.id)}>
              <div>
                <strong>
                  {String(
                    r.name ??
                      r.title ??
                      r.displayName ??
                      r.label ??
                      r.caption ??
                      r.externalItemId ??
                      r.category ??
                      r.section ??
                      `Record ${i + 1}`,
                  )}
                </strong>
                <p>
                  {String(
                    r.description ??
                      r.instructions ??
                      r.value ??
                      r.reason ??
                      r.role ??
                      "",
                  )}
                </p>
                <small>
                  {[
                    r.isEnabled === false ? "Disabled" : "",
                    r.isVisible === false ? "Hidden" : "",
                    r.isApproved === true ? "Approved" : "",
                    r.isActive === false ? "Inactive" : "",
                    r.etbPrice ? etb(Number(r.etbPrice)) : "",
                    r.sortOrder !== undefined ? `Order ${r.sortOrder}` : "",
                  ]
                    .filter(Boolean)
                    .join(" · ")}
                </small>
              </div>
              <div className="button-row">
                <EntityEditor
                  collection={collection}
                  record={record}
                  title={title.toLowerCase()}
                />
                {allowDelete && (
                  <DeleteRecord collection={collection} id={String(r.id)} />
                )}
              </div>
            </div>
          );
        })}
        {!records.length && (
          <p className="help-text">No records yet. Add one to get started.</p>
        )}
      </div>
    </section>
  );
}
export function FortniteAdmin({
  state: s,
  query = "",
  page = 1,
  nowMs,
}: {
  state: State;
  query?: string;
  page?: number;
  nowMs: number;
}) {
  const hidden = (i: State["shopItems"][number]) =>
    s.exclusions.some(
      (e) =>
        e.isActive &&
        (e.externalItemId === i.externalId ||
          e.category === i.category ||
          e.section === i.section),
    );
  // Problem items first: excluded, not giftable, or leaving the shop within a day.
  const rank = (i: State["shopItems"][number]) =>
    hidden(i) || !i.isGiftable
      ? 0
      : i.outDate && Date.parse(i.outDate) - nowMs < 86400000
        ? 1
        : 2;
  const found = s.shopItems
    .filter((i) =>
      [i.name, i.externalId, i.category, i.section]
        .join(" ")
        .toLowerCase()
        .includes(query.toLowerCase()),
    )
    .sort((a, b) => rank(a) - rank(b));
  const shopPage = found.slice(
    (page - 1) * ADMIN_PAGE_SIZE,
    page * ADMIN_PAGE_SIZE,
  );
  return (
    <>
      <AdminHeading
        title="Fortnite operations"
        description="Manage packages, shop exclusions, seller accounts, and gift activity."
        action={
          <ActionButton
            url="/api/admin/sync"
            payload={{ type: "fortnite" }}
            success="Shop refreshed"
          >
            Refresh shop
          </ActionButton>
        }
      />
      <div className="notice">
        <strong>{s.shopHealth.status}</strong>
        <span>
          Last refresh: {new Date(s.shopHealth.lastUpdated).toLocaleString()} ·{" "}
          {s.shopHealth.error}
        </span>
      </div>
      <details className="panel fold-card">
        <summary>V-Bucks packages and shop exclusions</summary>
      <RecordList
        collection="packages"
        title="V-Bucks packages"
        records={s.packages}
        template={createSeed().packages[0]}
      />
      <div className="panel">
        <h2>Seller accounts</h2>
        <Link prefetch={false} className="button button-outline" href="/admin/epic-accounts">
          Open Epic Account Manager
        </Link>
      </div>
      <RecordList
        collection="exclusions"
        title="Shop exclusions"
        records={s.exclusions}
        template={{
          ...base("new"),
          externalItemId: null,
          category: null,
          section: null,
          reason: "",
          isActive: true,
        }}
      />
      </details>
      <form className="toolbar sticky-search">
        <label>
          Find a shop item
          <input name="q" defaultValue={query} placeholder="Item name or section" />
        </label>
        <button className="button button-outline">Search</button>
        <span className="muted">{found.length} items</span>
      </form>
      <div className="panel">
        <h2>Current shop</h2>
        <div className="table-scroll">
          <table className="responsive-admin-table compact-phone-table">
            <thead>
              <tr>
                <th>Item</th>
                <th>Category / section</th>
                <th>V-Bucks</th>
                <th>Visibility</th>
                <th>Action</th>
              </tr>
            </thead>
            <tbody>
              {shopPage.map((i) => (
                <tr key={i.id}>
                  <td>
                    {i.name}
                    <small>{i.externalId}</small>
                    {i.outDate && (
                      <small>
                        Leaves the shop{" "}
                        {new Date(i.outDate).toLocaleString("en-GB", {
                          timeZone: s.settings.timezone,
                        })}
                      </small>
                    )}
                  </td>
                  <td>
                    {i.category} · {i.section}
                  </td>
                  <td>{i.vbucksAmount}</td>
                  <td>
                    {hidden(i)
                      ? "Excluded"
                      : i.isGiftable
                        ? "Eligible"
                        : "Not giftable"}
                  </td>
                  <td>
                    <EntityEditor
                      create
                      collection="exclusions"
                      title="exclusion"
                      record={{
                        ...base("new"),
                        externalItemId: i.externalId,
                        category: null,
                        section: null,
                        reason: "Hidden by owner",
                        isActive: true,
                      }}
                    />
                  </td>
                </tr>
              ))}
            </tbody>
          </table>
        </div>
        <div className="pagination">
          {page > 1 && (
            <Link
              prefetch={false}
              href={`/admin/fortnite?page=${page - 1}&q=${encodeURIComponent(query)}`}
            >
              ← Previous
            </Link>
          )}
          <span>Page {page}</span>
          {found.length > page * ADMIN_PAGE_SIZE && (
            <Link
              prefetch={false}
              href={`/admin/fortnite?page=${page + 1}&q=${encodeURIComponent(query)}`}
            >
              Next →
            </Link>
          )}
        </div>
      </div>
      <div className="panel">
        <h2>Gift activity</h2>
        {s.sellerAccounts.filter((a) => !a.isDeleted).map((a) => {
          const gifts = s.giftFulfillments.filter(
            (g) => g.sellerAccountId === a.id,
          );
          return (
            <div className="record-row" key={a.id}>
              <CopyableValue value={a.displayName} label="Epic username" epic />
              <span>
                {gifts.length} total gifts ·{" "}
                {
                  gifts.filter(
                    (g) =>
                      Date.parse(g.giftedAt) > new Date().getTime() - 86400000,
                  ).length
                }{" "}
                in the last 24 hours
              </span>
            </div>
          );
        })}
      </div>
    </>
  );
}
export function ContentAdmin({ state: s }: { state: State }) {
  return (
    <>
      <AdminHeading
        title="Make the store yours."
        description="Edit policies, storefront content, and approved customer proof."
      />
      <div className="notice">
        Before approving a proof image, remove private contact details, payment
        information, and confidential chat content.
      </div>
      <RecordList
        collection="proofs"
        title="Customer proof"
        records={s.proofs}
        template={createSeed().proofs[0]}
      />
      <RecordList
        collection="content"
        title="Content and legal pages"
        records={s.content}
        template={{
          ...base("new"),
          key: "new-content",
          title: "New content",
          body: "",
          isEnabled: true,
          updatedBy: "",
        }}
      />
    </>
  );
}
export function SettingsAdmin({
  state: s,
  section = "General",
  moreLinks = [],
}: {
  state: State;
  section?: string;
  /** Rarely used pages (Analytics, Staff, Audit) reached from here, not the menu. */
  moreLinks?: { href: string; label: string }[];
}) {
  const groups: Record<string, string[]> = {
    "Purchase notices": Object.keys(epicSettings).filter(
      (k) => k !== "sellerAssignmentMode",
    ),
    "Availability approvals": [
      "approvalValidityHours",
      "approvalPendingText",
      "approvalApprovedText",
      "cartIntroText",
    ],
    "Seller assignment": [
      "sellerAssignmentMode",
      "giftLimitWarningThreshold",
      "friendshipWaitHours",
    ],
    General: [
      "storeName",
      "shortName",
      "timezone",
      "currency",
      "maintenanceMode",
      "orderPrefix",
    ],
    Branding: [
      "logoUrl",
      "faviconUrl",
      "accentColor",
      "defaultSeoTitle",
      "defaultSeoDescription",
    ],
    Catalog: ["catalogMode"],
    Pricing: ["roundingMode", "roundingIncrement"],
    Fortnite: [
      "etbPer100Vbucks",
      "giftingPolicyText",
      "regionalWarningText",
      "giftingPolicyEnabled",
    ],
    Fulfillment: [
      "defaultFulfillmentMode",
      "manualInstructions",
      "vbucksInstructions",
    ],
    Checkout: ["phoneField", "emailField"],
    "Customer accounts": [
      "customerEmailRequired",
      "customerGoogleEnabled",
      "chatAllowClosedReplies",
    ],
    "Customer service": [
      "supportTelegramUsername",
      "supportDiscordUsername",
    ],
  };
  const tabs = [
    ...Object.keys(groups),
    "Identity platforms",
    "Product requirements",
    "Payments",
    "Communication",
    "Seller Accounts",
    "Legal",
    "Security",
    "Notifications",
  ];
  return (
    <>
      <AdminHeading
        title="Store settings"
        description="Configuration changes take effect without a deployment."
      />
      {moreLinks.length > 0 && (
        <nav className="settings-more-links" aria-label="More store tools">
          <span className="muted">Also here:</span>
          {moreLinks.map((l) => (
            <Link prefetch={false} key={l.href} className="button button-outline button-sm" href={l.href}>
              {l.label}
            </Link>
          ))}
        </nav>
      )}
      <nav className="category-tabs">
        {tabs.map((t) => (
          <Link
            className={t === section ? "active" : ""}
            href={`/admin/settings?section=${encodeURIComponent(t)}`}
            key={t}
          >
            {t}
          </Link>
        ))}
      </nav>
      {section === "Pricing" && (
        <p className="notice">
          The dollar-to-birr exchange rate is set in the{" "}
          <Link prefetch={false} href="/admin/pricing">
            Pricing Engine
          </Link>
          , so there is only one place to change it. Fortnite wait time and
          gift limits are under Seller assignment.
        </p>
      )}
      {groups[section] && (
        <SettingsForm
          key={section}
          settings={s.settings}
          title={section}
          fields={groups[section]}
        />
      )}{" "}
      {section === "Identity platforms" && (
        <RecordList
          collection="identityPlatforms"
          title="Gaming identity platform"
          records={s.identityPlatforms}
          template={{
            ...identityDefaults[0],
            id: "new",
            code: "CUSTOM",
            name: "New platform",
            placeholder: "ExampleUsername",
            sortOrder: s.identityPlatforms.length,
          }}
        />
      )}
      {section === "Product requirements" && (
        <>
          <p className="notice">
            Specific product rules take precedence, followed by fulfillment mode
            and product type. Leave Product ID blank for a general rule.
            Existing orders keep their saved requirements.
          </p>
          <RecordList
            collection="requirementConfigs"
            title="Product requirement"
            records={s.requirementConfigs}
            template={{
              ...requirementDefaults[0],
              id: "new",
              name: "New requirements",
              isEnabled: false,
            }}
          />
        </>
      )}
      {section === "Payments" && (
        <><SettingsForm key="payment-window" settings={s.settings} title="Payment verification limits" fields={["paymentWindowMinutes", "paymentSubmissionLimit", "autoApprovePaymentLimitEtb"]} />
          <p className="notice">
            Automatic approval: payments Verify.ET matches exactly (right amount,
            our receiving account, inside the payment window) up to the limit
            above are approved without a person. Set 0 to keep every approval
            manual. Anything unusual always waits for you.
          </p><RecordList
          collection="paymentMethods"
          title="Payment methods"
          records={s.paymentMethods.map((m) => ({
            verificationProvider: "MANUAL",
            referenceNamespace: "ET_TRANSFER",
            verificationReceiverIdentifier: m.accountIdentifier,
            verificationBank: "telebirr",
            ...m,
          }))}
          template={{
            ...createSeed().paymentMethods[0],
            verificationProvider: "MANUAL",
            referenceNamespace: "ET_TRANSFER",
            verificationReceiverIdentifier: "",
            verificationBank: "telebirr",
          }}
          allowDelete={false}
        /></>
      )}{" "}
      {section === "Communication" && (
        <>
          <div className="notice">
            <strong>Optional Telegram support</strong>
            <p>
              Customers pay and communicate in their YeneLoot account. Manage
              order conversations in Customer inbox and approve transactions in
              Payment review. Enabled Telegram contacts appear as additional
              support options; use a support account or writable group that can
              receive messages.
            </p>
            <p>
              Friendship and 48-hour eligibility must be checked by your team in
              the order workflow. This site does not have access to Epic account
              friendship data.
            </p>
          </div>
          <RecordList
            collection="contactMethods"
            title="Support contacts"
            records={s.contactMethods}
            template={createSeed().contactMethods[0]}
          />
        </>
      )}{" "}
      {section === "Seller Accounts" && <EpicAccountsAdmin state={s} />}{" "}
      {section === "Legal" && (
        <RecordList
          collection="content"
          title="Legal pages"
          records={s.content.filter((c) =>
            ["terms", "privacy", "refund", "gifting", "disclaimer"].includes(
              c.key,
            ),
          )}
          template={{
            ...base("new"),
            key: "policy",
            title: "Policy",
            body: "",
            isEnabled: true,
            updatedBy: "",
          }}
        />
      )}{" "}
      {section === "Security" && (
        <div className="panel">
          <h2>Security controls</h2>
          <p>
            Administrator sessions are verified on the server. Permissions are
            checked for every operation. Customer payments, chats and deliveries
            require the owning account. Uploads are private, validated and
            re-encoded. Audit records preserve configuration changes.
          </p>
          <p className="help-text">
            Configure Supabase Auth and RLS before production. Manage staff
            access in the Staff area. Session secrets and API keys are server
            environment variables, never browser-editable settings.
          </p>
        </div>
      )}{" "}
      {section === "Notifications" && (
        <div className="panel">
          <h2>Account notifications</h2>
          <p>
            Customers and staff receive in-app updates for messages, payment
            reviews, delivery and order changes. The Updates menu shows unread
            notifications. Email, Telegram and push notifications are not sent
            automatically.
          </p>
        </div>
      )}
    </>
  );
}
export function StaffAdmin({ state: s }: { state: State }) {
  return (
    <>
      <AdminHeading
        title="Your team"
        description="Only a Super Admin can invite, disable, and change staff access."
      />
      <StaffInvite />
      <div className="panel">
        <h2>Staff accounts</h2>
        {s.staff.map((staff) => (
          <div className="record-row" key={staff.id}>
            <div>
              <strong>{staff.displayName}</strong>
              <p>
                {staff.email} · {staff.role} ·{" "}
                {staff.isActive ? "Active" : "Disabled"}
              </p>
            </div>
            <EntityEditor
              collection="staff"
              title={staff.displayName}
              record={staff}
            />
          </div>
        ))}
      </div>
    </>
  );
}
