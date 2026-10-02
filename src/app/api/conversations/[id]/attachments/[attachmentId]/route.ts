import { portalActor } from "@/server/customer-auth";
import { readOperationalState } from "@/server/repository";
import { conversationAccess } from "@/lib/portal-workflow";
import { readPrivateImage } from "@/server/private-delivery";
import { apiError } from "@/server/http";
export async function GET(
  request: Request,
  { params }: { params: Promise<{ id: string; attachmentId: string }> },
) {
  try {
    const actor = await portalActor(
        new URL(request.url).searchParams.get("staff") === "1",
      ),
      { id, attachmentId } = await params,
      s = await readOperationalState();
    conversationAccess(s, id, actor);
    const attachment = s.chatAttachments.find(
        (a) => a.id === attachmentId && a.conversationId === id,
      ),
      message = s.chatMessages.find((m) => m.id === attachment?.messageId);
    if (!attachment || !message || message.redactedAt)
      throw new Error("Forbidden: attachment not available");
    const data = await readPrivateImage(attachment.storagePath);
    return new Response(new Uint8Array(data).buffer, {
      headers: {
        "Content-Type": "image/webp",
        "Cache-Control": "private, no-store",
        "X-Content-Type-Options": "nosniff",
        "Content-Disposition": 'inline; filename="order-image.webp"',
      },
    });
  } catch (error) {
    return apiError(error);
  }
}
