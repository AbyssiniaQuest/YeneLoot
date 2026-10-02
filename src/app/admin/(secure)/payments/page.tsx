import { PortalListRefresh } from "@/components/portal-list-refresh";
import Link from "next/link";
import { CheckCircle2 } from "lucide-react";
import { requireAdmin } from "@/server/auth";
import { readOperationalState as readState } from "@/server/repository";
import { PaymentReview } from "@/components/portal-admin";
import { AdminHeading } from "@/components/admin-views";

export default async function Payments({
  searchParams,
}: {
  searchParams: Promise<{ all?: string; filter?: string }>;
}) {
  await requireAdmin("payments");
  const s = await readState(),
    params = await searchParams;

  const currentTab = params.all === "1" ? "all" : params.filter || "pending";

  const pendingRows = s.paymentVerifications.filter(
    (v) => !["VERIFIED", "REJECTED"].includes(v.status),
  );
  const autoVerifiedRows = s.paymentVerifications.filter(
    (v) => v.status === "AUTO_VERIFIED_AWAITING_ADMIN",
  );
  const allRows = s.paymentVerifications;

  const rows = (
    currentTab === "all"
      ? allRows
      : currentTab === "auto"
        ? autoVerifiedRows
        : pendingRows
  ).sort((a, b) => b.createdAt.localeCompare(a.createdAt));

  const tabs = [
    {
      id: "pending",
      label: "Needs Review",
      count: pendingRows.length,
      href: "/admin/payments",
    },
    {
      id: "auto",
      label: "Auto-Verified Awaiting Approval",
      count: autoVerifiedRows.length,
      href: "/admin/payments?filter=auto",
    },
    {
      id: "all",
      label: "All Payment History",
      count: allRows.length,
      href: "/admin/payments?all=1",
    },
  ];

  return (
    <>
      <PortalListRefresh />
      <AdminHeading
        title="Payment Verifications"
        description="Verify and approve incoming Telebirr and CBE transfers to unlock customer order fulfillment."
      />

      {/* Filter Tabs */}
      <div className="admin-chat-tabs">
        {tabs.map((tab) => (
          <Link
            prefetch={false}
            key={tab.id}
            href={tab.href}
            className={`admin-chat-tab ${currentTab === tab.id ? "active" : ""}`}
          >
            <span>{tab.label}</span>
            <span className="admin-tab-count">{tab.count}</span>
          </Link>
        ))}
      </div>

      {/* Payment Reviews Grid */}
      <div className="admin-payments-stack">
        {rows.map((p) => (
          <PaymentReview
            key={p.id}
            payment={{
              ...p,
              orderNumber: s.orders.find((o) => o.id === p.orderId)?.orderNumber,
              customerUsername: s.customerProfiles.find((c) => c.id === p.customerId)?.username,
              methodName: s.paymentMethods.find((m) => m.id === p.paymentMethodId)?.name || "Unknown method",
            }}
          />
        ))}

        {!rows.length && (
          <div className="panel empty-state">
            <CheckCircle2 size={36} className="text-success" />
            <h3>No pending payment reviews</h3>
            <p>All customer payment submissions have been reviewed and approved.</p>
          </div>
        )}
      </div>
    </>
  );
}
