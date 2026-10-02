import { assertOrigin } from "@/server/auth";
import { portalActor } from "@/server/customer-auth";
import { mutateState, readOperationalState } from "@/server/repository";
import { apiError } from "@/server/http";
export async function GET(request: Request) {
  try {
    const actor = await portalActor(
        new URL(request.url).searchParams.get("staff") === "1",
      ),
      s = await readOperationalState();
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
    return apiError(error);
  }
}
export async function POST(request: Request) {
  try {
    assertOrigin(request);
    const actor = await portalActor(
      new URL(request.url).searchParams.get("staff") === "1",
    );
    await mutateState((s) => {
      for (const n of s.notifications)
        if (n.userId === actor.id && n.audience === actor.kind)
          n.readAt ??= new Date().toISOString();
    });
    return Response.json({ ok: true });
  } catch (error) {
    return apiError(error);
  }
}
