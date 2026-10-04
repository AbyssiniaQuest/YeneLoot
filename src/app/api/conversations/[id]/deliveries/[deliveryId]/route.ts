import { z } from "zod";
import { assertOrigin } from "@/server/auth";
import { portalActor } from "@/server/customer-auth";
import { mutateState, readOperationalState, consumeRateLimit } from "@/server/repository";
import { conversationAccess, auditPortal } from "@/lib/portal-workflow";
import { decryptDeliveryCode } from "@/server/private-delivery";
import { apiError, readJson } from "@/server/http";
export async function POST(
  request: Request,
  { params }: { params: Promise<{ id: string; deliveryId: string }> },
) {
  try {
    assertOrigin(request);
    const actor = await portalActor(
        new URL(request.url).searchParams.get("staff") === "1",
      ),
      { id, deliveryId } = await params;
    await consumeRateLimit(`delivery:${actor.id}`, 30, 60000);
    const input = z
      .object({ action: z.enum(["reveal", "acknowledge"]) })
      .strict()
      .parse(await readJson(request));
    const s = await readOperationalState();
    conversationAccess(s, id, actor);
    const d = s.deliveries.find(
      (d) => d.id === deliveryId && d.conversationId === id,
    );
    if (!d || s.chatMessages.find((m) => m.id === d.messageId)?.redactedAt)
      throw new Error("Forbidden: delivery not available");
    if (input.action === "reveal") {
      if (!d.codeEncrypted) throw new Error("No delivery code on this record");
      const code = decryptDeliveryCode(d.codeEncrypted, d.id);
      // An audit entry only: no games catalog needed.
      await mutateState((state) =>
        auditPortal(state, actor.id, "delivery-code-viewed", d.id),
        { gameIds: [] },
      );
      return Response.json(
        { code },
        { headers: { "Cache-Control": "private, no-store" } },
      );
    }
    if (actor.kind !== "CUSTOMER")
      throw new Error("Only the customer can acknowledge receipt");
    await mutateState((state) => {
      conversationAccess(state, id, actor);
      const delivery = state.deliveries.find((v) => v.id === d.id)!;
      delivery.acknowledgedAt ??= new Date().toISOString();
      auditPortal(state, actor.id, "delivery-acknowledged", d.id);
    }, { gameIds: [] });
    return Response.json({ ok: true });
  } catch (error) {
    return apiError(error);
  }
}
