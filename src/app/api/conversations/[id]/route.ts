import { z } from "zod";
import { assertOrigin } from "@/server/auth";
import { portalActor } from "@/server/customer-auth";
import { mutateState, readOperationalState } from "@/server/repository";
import {
  conversationAccess,
  markConversationRead,
} from "@/lib/portal-workflow";
import { conversationView } from "@/server/portal-view";
import { apiError, readJson } from "@/server/http";
import { limitRequest, rateLimitResponse } from "@/server/route-limits";
export async function GET(
  request: Request,
  { params }: { params: Promise<{ id: string }> },
) {
  try {
    // The chat polls this every few seconds. Counted in this server's memory
    // (no database call for a read): per address first, then per person.
    await limitRequest(request, {
      key: "conv-get",
      store: "memory",
      perIp: [600, 60],
    });
    const url = new URL(request.url),
      actor = await portalActor(url.searchParams.get("staff") === "1"),
      { id } = await params;
    await limitRequest(request, {
      key: "conv-get",
      store: "memory",
      userId: actor.id,
      perUser: [120, 60],
    });
    // Not a forced full-state read any more: a snapshot at most 2 seconds old.
    // Anything written on this server clears the snapshot first, so a message
    // the customer just sent shows at once; the age limit only bounds how late
    // a write made by another server instance can appear.
    const s = await readOperationalState({ maxAgeMs: 2000 });
    return Response.json(
      conversationView(
        s,
        conversationAccess(s, id, actor),
        actor,
        url.searchParams.get("before") || undefined,
      ),
      { headers: { "Cache-Control": "private, no-store" } },
    );
  } catch (error) {
    return rateLimitResponse(error) ?? apiError(error);
  }
}
export async function POST(
  request: Request,
  { params }: { params: Promise<{ id: string }> },
) {
  try {
    assertOrigin(request);
    await limitRequest(request, { key: "conv-read", perIp: [600, 60] });
    const actor = await portalActor(
        new URL(request.url).searchParams.get("staff") === "1",
      ),
      { id } = await params;
    await limitRequest(request, {
      key: "conv-read",
      userId: actor.id,
      perUser: [120, 60],
    });
    const input = z
        .object({ through: z.iso.datetime().optional() })
        .strict()
        .parse(await readJson(request));
    await mutateState((s) =>
      markConversationRead(
        s,
        conversationAccess(s, id, actor),
        actor,
        input.through,
      ),
      {gameIds:[]},
    );
    return Response.json({ ok: true });
  } catch (error) {
    return rateLimitResponse(error) ?? apiError(error);
  }
}
