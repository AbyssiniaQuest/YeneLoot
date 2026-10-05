"use client";
import { useEffect, useState } from "react";
import Link from "next/link";
import type { UserNotification } from "@/lib/portal-types";
import { portalPost } from "./portal-account";
import { createBrowserClient } from "@supabase/ssr";
import { Bell } from "lucide-react";
export function PortalNotifications({ staff = false }: { staff?: boolean }) {
  const [data, setData] = useState<{
      unread: number;
      notifications: UserNotification[];
    }>({ unread: 0, notifications: [] }),
    [error, setError] = useState("");
  const endpoint = `/api/portal/notifications${staff ? "?staff=1" : ""}`;
  useEffect(() => {
    let active = true,
      realtimeReady = false,
      lastRefresh = 0,
      inFlight = false;
    const refresh = async () => {
      if (document.hidden || inFlight) return;
      inFlight=true;
      try {
        const r = await fetch(endpoint, { cache: "no-store" });
        if (r.ok && active) setData(await r.json());
        lastRefresh = Date.now();
      } catch {} finally {inFlight=false;}
    };
    void refresh();
    const timer = setInterval(() => {
      if (!realtimeReady || Date.now() - lastRefresh >= 60000) void refresh();
    }, 10000);
    const visible = () => {
      if (!document.hidden) void refresh();
    };
    document.addEventListener("visibilitychange", visible);
    let stop: (() => void) | undefined;
    if (
      process.env.NEXT_PUBLIC_SUPABASE_URL &&
      process.env.NEXT_PUBLIC_SUPABASE_ANON_KEY
    ) {
      const client = createBrowserClient(
        process.env.NEXT_PUBLIC_SUPABASE_URL,
        process.env.NEXT_PUBLIC_SUPABASE_ANON_KEY,
      );
      // Existing RLS restricts every event to this customer or staff recipient.
      const channel = client
        .channel(`notifications-${staff ? "staff" : "customer"}`)
        .on(
          "postgres_changes",
          { event: "*", schema: "public", table: "user_notifications" },
          () => void refresh(),
        )
        .subscribe((status) => {
          realtimeReady = status === "SUBSCRIBED";
        });
      stop = () => {
        void client.removeChannel(channel);
      };
    }
    return () => {
      active = false;
      clearInterval(timer);
      document.removeEventListener("visibilitychange", visible);
      stop?.();
    };
  }, [endpoint, staff]);
  return (
    <details className="portal-notifications">
      <summary aria-label={data.unread > 0 ? `Updates, ${data.unread} unread` : "Updates"}>
        <Bell size={18} className="pn-icon" aria-hidden="true" />
        <span className="pn-label">Updates</span>
        {data.unread > 0 && <b>{data.unread}</b>}
      </summary>
      <div className="panel portal-notification-list">
        <h3>Notifications</h3>
        {data.notifications.length ? (
          <>
            <button
              onClick={async () => {
                try {
                  await portalPost(endpoint, {});
                  setData((d) => ({
                    ...d,
                    unread: 0,
                    notifications: d.notifications.map((n) => ({
                      ...n,
                      readAt: new Date().toISOString(),
                    })),
                  }));
                } catch {
                  setError("Could not mark updates as read");
                }
              }}
            >
              Mark all as read
            </button>
            {data.notifications.map((n) => (
              <Link prefetch={false}
                key={n.id}
                className="portal-row"
                href={
                  n.conversationId
                    ? `${staff ? "/admin" : "/account"}/chats/${n.conversationId}`
                    : staff
                      ? n.type === "DAILY_SUMMARY"
                        ? "/admin"
                        : "/admin/orders"
                      : "/account/orders"
                }
              >
                <span>
                  {!n.readAt && "● "}
                  {n.title}
                  <small>{n.body}</small>
                </span>
              </Link>
            ))}
          </>
        ) : (
          <p>You’re all caught up.</p>
        )}
        {error && <p role="alert">{error}</p>}
      </div>
    </details>
  );
}
