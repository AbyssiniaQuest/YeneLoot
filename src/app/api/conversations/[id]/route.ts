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
export async function GET(
  request: Request,
  { params }: { params: Promise<{ id: string }> },
) {
  try {
    const url = new URL(request.url),
      actor = await portalActor(url.searchParams.get("staff") === "1"),
      { id } = await params,
      s = await readOperationalState(true);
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
    return apiError(error);
  }
}
export async function POST(
  request: Request,
  { params }: { params: Promise<{ id: string }> },
) {
  try {
    assertOrigin(request);
    const actor = await portalActor(
        new URL(request.url).searchParams.get("staff") === "1",
      ),
      { id } = await params,
      input = z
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
    return apiError(error);
  }
}
