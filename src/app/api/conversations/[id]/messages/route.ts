import { randomUUID } from "node:crypto";
import { z } from "zod";
import { assertOrigin } from "@/server/auth";
import { portalActor } from "@/server/customer-auth";
import { consumeRateLimit, mutateState, readOperationalState } from "@/server/repository";
import {
  conversationAccess,
  assertChatWritable,
  sendMessage,
} from "@/lib/portal-workflow";
import {
  validateChatImage,
  savePrivateImage,
  removeUnsentImage,
} from "@/server/private-delivery";
import { apiError, readUploadForm } from "@/server/http";
import { limitRequest, rateLimitResponse } from "@/server/route-limits";
import { assertChatImageQuota } from "@/lib/chat-quota";
export async function POST(
  request: Request,
  { params }: { params: Promise<{ id: string }> },
) {
  let storagePath: string | null = null;
  try {
    assertOrigin(request);
    // Per address (generous, customers share addresses) before any work is
    // done; the per-person cap below is the tighter one.
    await limitRequest(request, { key: "chat-ip", perIp: [300, 60] });
    const actor = await portalActor(
        new URL(request.url).searchParams.get("staff") === "1",
      ),
      { id } = await params;
    await consumeRateLimit(`chat:${actor.id}`, 30, 60000);
    const s = await readOperationalState(),
      c = conversationAccess(s, id, actor);
    assertChatWritable(s, c, actor);
    const form = await readUploadForm(request);
    for (const key of form.keys())
      if (!["body", "clientMessageId", "image"].includes(key))
        throw new Error("Unsupported message field");
    const body = z
        .string()
        .max(4000)
        .parse(form.get("body") || ""),
      clientMessageId = z.uuid().parse(form.get("clientMessageId"));
    const existing = s.chatMessages.find(
      (m) =>
        m.conversationId === id &&
        m.senderUserId === actor.id &&
        m.clientMessageId === clientMessageId,
    );
    if (existing) return Response.json({ id: existing.id });
    const file = form.get("image"),
      attachmentId = randomUUID();
    let image: Awaited<ReturnType<typeof validateChatImage>> | null = null;
    if (file instanceof File && file.size) {
      image = await validateChatImage(file);
      // Storage quotas (per conversation, per person per day), before the
      // file is stored. Checked again inside the transaction below.
      assertChatImageQuota(s.chatAttachments, id, actor.id, image.bytes.length);
      storagePath = `${id}/${attachmentId}.webp`;
      await savePrivateImage(storagePath, image.bytes);
    }
    const result = await mutateState((state) => {
      const duplicate = state.chatMessages.find(
        (m) =>
          m.conversationId === id &&
          m.senderUserId === actor.id &&
          m.clientMessageId === clientMessageId,
      );
      if (duplicate) return { id: duplicate.id, stored: false };
      if (image)
        assertChatImageQuota(
          state.chatAttachments,
          id,
          actor.id,
          image.bytes.length,
        );
      const message = sendMessage(
        state,
        id,
        actor,
        body,
        clientMessageId,
        Boolean(image),
      );
      if (
        image &&
        storagePath &&
        !state.chatAttachments.some((a) => a.messageId === message.id)
      )
        state.chatAttachments.push({
          id: attachmentId,
          messageId: message.id,
          conversationId: id,
          uploadedBy: actor.id,
          storagePath,
          originalFilename: image.originalFilename,
          mimeType: "image/webp",
          sizeBytes: image.bytes.length,
          createdAt: new Date().toISOString(),
        });
      return { id: message.id, stored: Boolean(image && storagePath) };
      // Chat messages never touch games or prices: skip the games catalog.
    }, { gameIds: [] });
    if (storagePath && !result.stored) await removeUnsentImage(storagePath);
    return Response.json({ id: result.id }, { status: 201 });
  } catch (error) {
    if (storagePath) await removeUnsentImage(storagePath);
    return rateLimitResponse(error) ?? apiError(error);
  }
}
