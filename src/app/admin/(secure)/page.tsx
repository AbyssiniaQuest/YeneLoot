import { DailyQueue, StoreReadiness } from "@/components/order-workflow";
import { TodayQueue } from "@/components/today-queue";
import { currentAdmin } from "@/server/auth";
import { readOperationalState as readState } from "@/server/repository";
import { Dashboard, AdminHeading } from "@/components/admin-views";
import { hasPermission } from "@/lib/permissions";
export default async function AdminHome({
  searchParams,
}: {
  searchParams: Promise<{ queue?: string; q?: string }>;
}) {
  const admin = await currentAdmin();
  if (!admin) return null;
  if (!hasPermission(admin.role, "orders"))
    return (
      <>
        <AdminHeading
          title="Welcome to your workspace."
          description="Choose an available section in the navigation to manage the store."
        />
        <div className="panel">
          <h2>{admin.displayName}</h2>
          <p>
            Your role: {admin.role.replaceAll("_", " ")}. Access is limited to
            your assigned responsibilities.
          </p>
        </div>
      </>
    );
  const state = await readState(),
    q = await searchParams;
  return (
    <>
      <TodayQueue
        state={state}
        canReviewPayments={hasPermission(admin.role, "payments")}
      />
      <details className="panel today-full-queue" open={Boolean(q.queue || q.q)}>
        <summary>Every open order, by step</summary>
        <DailyQueue state={state} selected={q.queue ?? "all"} query={q.q} compact />
      </details>
      {hasPermission(admin.role, "settings") && (
        <StoreReadiness state={state} />
      )}
      <details className="admin-performance">
        <summary>Store performance and activity</summary>
        <Dashboard state={state} />
      </details>
    </>
  );
}
