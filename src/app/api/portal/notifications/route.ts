import { assertOrigin } from "@/server/auth";
import { portalActor } from "@/server/customer-auth";
import { mutateState, readOperationalState } from "@/server/repository";
import { apiError } from "@/server/http";
import { limitRequest, rateLimitResponse } from "@/server/route-limits";
export async function GET(request: Request) {
  try {
    // Polled every few seconds by every open page; counted in memory.
    await limitRequest(request, {
      key: "notif-get",
      store: "memory",
      perIp: [600, 60],
    });
    const actor = await portalActor(
      new URL(request.url).searchParams.get("staff") === "1",
    );
    await limitRequest(request, {
      key: "notif-get",
      store: "memory",
      userId: actor.id,
      perUser: [120, 60],
    });
    const s = await readOperationalState();
    const notifications = s.notifications
      .filter((n) => n.userId === actor.id && n.audience === actor.kind)
      .sort((a, b) => b.createdAt.localeCompare(a.createdAt));
    return Response.json(
      {
        unread: notifications.filter((n) => !n.readAt).length,
        notifications: notifications.slice(0, 30),
      },
      { headers: { "Cache-Control": "private, no-store" } },
    );
  } catch (error) {
    return rateLimitResponse(error) ?? apiError(error);
  }
}
export async function POST(request: Request) {
  try {
    assertOrigin(request);
    await limitRequest(request, { key: "notif-read", perIp: [300, 60] });
    const actor = await portalActor(
      new URL(request.url).searchParams.get("staff") === "1",
    );
    await limitRequest(request, {
      key: "notif-read",
      userId: actor.id,
      perUser: [60, 60],
    });
    // Only notifications change: no games catalog needed.
    await mutateState((s) => {
      for (const n of s.notifications)
        if (n.userId === actor.id && n.audience === actor.kind)
          n.readAt ??= new Date().toISOString();
    }, { gameIds: [] });
    return Response.json({ ok: true });
  } catch (error) {
    return rateLimitResponse(error) ?? apiError(error);
  }
}
