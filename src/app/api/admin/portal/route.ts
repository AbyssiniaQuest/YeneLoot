import { z } from "zod";
import { randomUUID } from "node:crypto";
import {
  assertOrderReadyForFulfillment,
  completeOrderDelivery,
} from "@/lib/orders";
import { assertOrigin, requireAdmin } from "@/server/auth";
import { mutateState } from "@/server/repository";
import {
  conversationAccess,
  reviewPayment,
  paymentTransition,
  notifyPortal,
  sendDelivery,
  systemMessage,
  auditPortal,
  assertStaff,
  type PortalActor,
} from "@/lib/portal-workflow";
import { hasPermission } from "@/lib/permissions";
import { encryptDeliveryCode } from "@/server/private-delivery";
import { apiError, readJson } from "@/server/http";
const schema = z.discriminatedUnion("action", [
  z
    .object({
      action: z.literal("review-payment"),
      verificationId: z.string(),
      approved: z.boolean(),
      confirmed: z.boolean(),
      note: z.string().trim().min(1).max(1000),
    })
    .strict(),
  z.object({ action: z.literal("payment-review-action"), verificationId: z.string(), decision: z.enum(["manual-review", "clarify"]), note: z.string().trim().min(1).max(1000) }).strict(),
  z
    .object({
      action: z.literal("assign"),
      conversationId: z.string(),
      staffId: z.string().nullable(),
    })
    .strict(),
  z
    .object({
      action: z.literal("unlock"),
      conversationId: z.string(),
      note: z.string().trim().min(1).max(1000),
    })
    .strict(),
  z.object({
    action: z.literal("close"),
    conversationId: z.string(),
    markDelivered: z.boolean().optional(),
  }).strict(),
  z
    .object({
      action: z.literal("note"),
      orderId: z.string(),
      body: z.string().trim().min(1).max(4000),
    })
    .strict(),
  z
    .object({
      action: z.literal("redact"),
      conversationId: z.string(),
      messageId: z.string(),
      reason: z.string().trim().min(1).max(500),
    })
    .strict(),
  z
    .object({
      action: z.literal("delivery"),
      conversationId: z.string(),
      title: z.string().trim().min(1).max(120),
      instructions: z.string().trim().min(1).max(8000),
      code: z.string().trim().max(2000).optional(),
      attachmentId: z.string().max(100).nullable().optional(),
      deliveryType: z.enum([
        "GAME_CODE",
        "DIGITAL_ITEM",
        "FORTNITE_GIFT",
        "VBUCKS_SERVICE",
        "INSTRUCTIONS",
        "OTHER",
      ]),
      clientMessageId: z.uuid(),
    })
    .strict(),
]);
export async function POST(request: Request) {
  try {
    assertOrigin(request);
    const admin = await requireAdmin(),
      actor: PortalActor = { kind: "ADMIN", id: admin.id, role: admin.role },
      input = schema.parse(await readJson(request));
    // The delivery id is chosen here so the code is bound to its delivery.
    const deliveryId = crypto.randomUUID();
    const encrypted =
      input.action === "delivery" && input.code
        ? encryptDeliveryCode(input.code, deliveryId)
        : null;
    await mutateState((s) => {
      if (input.action === "review-payment") {
        reviewPayment(
          s,
          input.verificationId,
          actor,
          input.approved,
          input.confirmed,
          input.note,
        );
        return;
      }
      if (input.action === "payment-review-action") {
        assertStaff(s, actor, "payments");
        const payment = s.paymentVerifications.find((item) => item.id === input.verificationId);
        if (!payment || ["VERIFIED", "REJECTED"].includes(payment.status)) throw new Error("Payment is already closed");
        paymentTransition(s, payment, "MANUAL_REVIEW", actor.id, "MANUAL", input.note);
        for (const job of s.paymentJobs.filter((item) => item.verificationId === payment.id)) {
          job.status = "DONE";
          job.leaseToken = null;
          job.leaseUntil = null;
        }
        const c = s.conversations.find((item) => item.orderId === payment.orderId);
        if (c && input.decision === "clarify") {
          c.manualUnlockedAt = new Date().toISOString();
          c.manualUnlockedBy = actor.id;
          c.status = "OPEN";
          systemMessage(s, c, "YeneLoot needs more information about your payment. Please reply in this order chat.");
          notifyPortal(s, c, "CUSTOMER", "Payment clarification needed", "PAYMENT");
        }
        return;
      }
      if (input.action === "note") {
        assertStaff(s, actor, "orders");
        if (!s.orders.some((o) => o.id === input.orderId))
          throw new Error("Order not found");
        s.internalNotes.push({
          id: crypto.randomUUID(),
          orderId: input.orderId,
          createdBy: actor.id,
          body: input.body,
          createdAt: new Date().toISOString(),
        });
        auditPortal(s, actor.id, "internal-note-added", input.orderId);
        return;
      }
      const c = conversationAccess(s, input.conversationId, actor),
        now = new Date().toISOString();
      if (input.action === "delivery") {
        sendDelivery(s, c.id, actor, {
          ...input,
          codeEncrypted: encrypted,
          deliveryId,
        });
        return;
      }
      if (input.action === "assign") {
        assertStaff(s, actor, "chats");
        if (
          input.staffId &&
          !s.staff.some(
            (staff) =>
              staff.id === input.staffId &&
              staff.isActive &&
              hasPermission(staff.role, "chats"),
          )
        )
          throw new Error("Select an active support staff member");
        if (
          admin.role === "ORDER_MANAGER" &&
          c.assignedStaffId &&
          c.assignedStaffId !== admin.id
        )
          throw new Error(
            "Only an administrator can reassign another staff member's conversation",
          );
        c.assignedStaffId = input.staffId;
        c.assignedAt = input.staffId ? now : null;
        c.updatedAt = now;
        auditPortal(s, actor.id, "chat-assigned", c.id, {
          staffId: input.staffId,
        });
      }
      if (input.action === "unlock") {
        assertStaff(s, actor, "chats");
        c.manualUnlockedAt = now;
        c.manualUnlockedBy = actor.id;
        c.status = "OPEN";
        c.closedAt = null;
        systemMessage(
          s,
          c,
          "YeneLoot opened this conversation to help with your order. Payment is still required before delivery.",
        );
        auditPortal(s, actor.id, "chat-manually-unlocked", c.id, {
          reason: input.note,
        });
      }
      if (input.action === "close") {
        assertStaff(s, actor, "chats");
        if (c.orderId) {
          const ord = s.orders.find((o) => o.id === c.orderId);
          if (ord) {
            if (
              input.markDelivered &&
              !["COMPLETED", "CANCELLED", "REFUNDED"].includes(ord.status)
            ) {
              // The same readiness rules as completing from the order page:
              // closing a chat must not deliver an unpaid or unverified order.
              assertOrderReadyForFulfillment(s, ord, {
                allowManualOverride: true,
              });
              const previousStatus = ord.status;
              completeOrderDelivery(s, ord, now);
              ord.updatedAt = now;
              s.orderHistory.push({
                id: randomUUID(),
                orderId: ord.id,
                previousStatus,
                newStatus: ord.status,
                adminId: actor.id,
                note: "Marked delivered when the order chat was closed",
                createdAt: now,
              });
            } else if (
              !["COMPLETED", "CANCELLED", "REFUNDED"].includes(ord.status)
            ) {
              throw new Error(
                "Complete the order before closing its fulfillment conversation",
              );
            }
          }
        }
        systemMessage(
          s,
          c,
          "Order fulfilled and delivered. This conversation is now closed. Your message history and delivered items remain available below.",
        );
        c.status = "CLOSED";
        c.closedAt = now;
        auditPortal(s, actor.id, "chat-closed", c.id);
      }
      if (input.action === "redact") {
        if (!["SUPER_ADMIN", "ADMIN"].includes(admin.role))
          throw new Error("Forbidden: administrator moderation required");
        const m = s.chatMessages.find(
          (m) => m.id === input.messageId && m.conversationId === c.id,
        );
        if (!m || m.isSystemMessage)
          throw new Error("This message cannot be redacted");
        m.body = "";
        m.redactedAt = now;
        m.redactedBy = actor.id;
        m.redactionReason = "Removed by administrator";
        auditPortal(s, actor.id, "chat-message-redacted", m.id, {
          reason: input.reason,
        });
      }
    });
    return Response.json({ ok: true });
  } catch (error) {
    return apiError(error);
  }
}
