import type { ChatAttachment } from "./portal-types";

/** Total image bytes allowed in one conversation. */
export const CHAT_CONVERSATION_BYTES = 25 * 1024 * 1024;
/** Images one person may upload in any rolling 24 hours. */
export const CHAT_IMAGES_PER_DAY = 50;

/**
 * Storage quotas for chat images, checked before a new attachment is kept.
 * Throws a friendly error when either cap would be exceeded.
 */
export function assertChatImageQuota(
  attachments: Pick<
    ChatAttachment,
    "conversationId" | "uploadedBy" | "sizeBytes" | "createdAt"
  >[],
  conversationId: string,
  userId: string,
  newBytes: number,
  now = Date.now(),
) {
  const inConversation = attachments
    .filter((a) => a.conversationId === conversationId)
    .reduce((sum, a) => sum + (a.sizeBytes || 0), 0);
  if (inConversation + newBytes > CHAT_CONVERSATION_BYTES)
    throw new Error(
      "This conversation has reached its image limit. Please describe the rest in text, or contact support if you need to send more.",
    );
  const today = attachments.filter(
    (a) =>
      a.uploadedBy === userId && Date.parse(a.createdAt) > now - 86_400_000,
  ).length;
  if (today >= CHAT_IMAGES_PER_DAY)
    throw new Error(
      "You have sent the maximum number of images for today. Please try again tomorrow, or describe it in text.",
    );
}
