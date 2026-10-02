import { PortalListRefresh } from "@/components/portal-list-refresh";
import Link from "next/link";
import { MessageSquare, Clock, User, ArrowRight, Search } from "lucide-react";
import { requireAdmin } from "@/server/auth";
import { readOperationalState as readState } from "@/server/repository";
import { unreadCount } from "@/lib/portal-workflow";
import { label } from "@/lib/utils";
import { AdminHeading } from "@/components/admin-views";

export default async function Inbox({
  searchParams,
}: {
  searchParams: Promise<{ filter?: string; q?: string }>;
}) {
  const admin = await requireAdmin("chats"),
    s = await readState(),
    q = await searchParams;

  const currentFilter = q.filter || "all";

  const allCount = s.conversations.length;
  const waitingCount = s.conversations.filter(
    (c) => c.status === "WAITING_FOR_STAFF",
  ).length;
  const mineCount = s.conversations.filter(
    (c) => c.assignedStaffId === admin.id,
  ).length;
  const unassignedCount = s.conversations.filter(
    (c) => !c.assignedStaffId,
  ).length;
  const unreadTotal = s.conversations.filter(
    (c) => unreadCount(s, c, admin.id) > 0,
  ).length;

  const chats = s.conversations
    .filter(
      (c) =>
        (currentFilter !== "mine" || c.assignedStaffId === admin.id) &&
        (currentFilter !== "unassigned" || !c.assignedStaffId) &&
        (currentFilter !== "waiting" || c.status === "WAITING_FOR_STAFF") &&
        (currentFilter !== "unread" || unreadCount(s, c, admin.id) > 0) &&
        (!q.q ||
          `${c.topic} ${s.customerProfiles.find((p) => p.id === c.customerId)?.username} ${s.orders.find((o) => o.id === c.orderId)?.orderNumber}`
            .toLowerCase()
            .includes(q.q.toLowerCase())),
    )
    .sort((a, b) => b.updatedAt.localeCompare(a.updatedAt));

  const filterTabs = [
    { id: "all", label: "All Chats", count: allCount },
    { id: "waiting", label: "Waiting for Staff", count: waitingCount },
    { id: "mine", label: "Assigned to Me", count: mineCount },
    { id: "unassigned", label: "Unassigned", count: unassignedCount },
    { id: "unread", label: "Unread", count: unreadTotal },
  ];

  return (
    <>
      <PortalListRefresh />
      <AdminHeading
        title="Customer Chats"
        description="Real-time customer conversations, order inquiries, and delivery fulfillment."
      />

      {/* Filter Tabs Bar */}
      <div className="admin-chat-tabs">
        {filterTabs.map((tab) => (
          <Link
            prefetch={false}
            key={tab.id}
            href={`/admin/chats?filter=${tab.id}${q.q ? `&q=${encodeURIComponent(q.q)}` : ""}`}
            className={`admin-chat-tab ${currentFilter === tab.id ? "active" : ""}`}
          >
            <span>{tab.label}</span>
            <span className="admin-tab-count">{tab.count}</span>
          </Link>
        ))}
      </div>

      {/* Search Toolbar */}
      <form className="admin-chat-search panel">
        <div className="search-input-wrapper">
          <Search size={16} className="search-icon" />
          <input
            name="q"
            defaultValue={q.q}
            placeholder="Search by customer, order #, or product title..."
          />
        </div>
        {currentFilter !== "all" && (
          <input type="hidden" name="filter" value={currentFilter} />
        )}
        <button className="button button-primary">Search</button>
      </form>

      {/* Chat List */}
      <div className="admin-chat-list">
        {chats.map((c) => {
          const customer = s.customerProfiles.find((p) => p.id === c.customerId);
          const order = s.orders.find((o) => o.id === c.orderId);
          const unread = unreadCount(s, c, admin.id);
          const staffAssignee = s.staff.find((p) => p.id === c.assignedStaffId);
          const isWaiting = c.status === "WAITING_FOR_STAFF";

          return (
            <Link
              prefetch={false}
              className={`admin-chat-card panel ${unread > 0 ? "unread" : ""}`}
              href={`/admin/chats/${c.id}`}
              key={c.id}
            >
              <div className="chat-card-avatar">
                <span className="avatar-initials">
                  {(customer?.username || "C")[0].toUpperCase()}
                </span>
              </div>

              <div className="chat-card-content">
                <div className="chat-card-top">
                  <div className="chat-customer-info">
                    <strong className="chat-customer-name">
                      {customer?.username || "Customer"}
                    </strong>
                    {order && (
                      <span className="chat-order-tag">
                        #{order.orderNumber}
                      </span>
                    )}
                  </div>
                  <time className="chat-card-time">
                    <Clock size={12} />
                    {new Date(c.updatedAt).toLocaleTimeString("en-US", {
                      hour: "2-digit",
                      minute: "2-digit",
                    })}
                  </time>
                </div>

                <div className="chat-card-topic">
                  <span>{c.topic}</span>
                </div>

                <div className="chat-card-meta">
                  <span
                    className={`status-badge ${
                      isWaiting
                        ? "status-badge-yellow"
                        : c.status === "CLOSED"
                          ? "status-badge-gray"
                          : "status-badge-blue"
                    }`}
                  >
                    {isWaiting ? "Waiting for Staff" : label(c.status)}
                  </span>

                  <span className="chat-assignee-tag">
                    <User size={13} />
                    {staffAssignee
                      ? staffAssignee.id === admin.id
                        ? "You"
                        : staffAssignee.displayName
                      : "Unassigned"}
                  </span>

                  {unread > 0 && (
                    <span className="chat-unread-badge">
                      {unread} new
                    </span>
                  )}
                </div>
              </div>

              <div className="chat-card-arrow">
                <ArrowRight size={18} />
              </div>
            </Link>
          );
        })}

        {!chats.length && (
          <div className="panel empty-state">
            <MessageSquare size={36} className="muted" />
            <h3>No conversations found</h3>
            <p>No customer chats match the current filter or search criteria.</p>
          </div>
        )}
      </div>
    </>
  );
}
