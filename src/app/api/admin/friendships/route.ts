import { z } from "zod";
import { assertOrigin, requireAdmin } from "@/server/auth";
import { mutateState } from "@/server/repository";
import { apiError, readJson } from "@/server/http";
import { identityKey } from "@/lib/manual-workflow";
import { activeFriendship } from "@/lib/epic-workflow";
export async function POST(request: Request) {
  try {
    assertOrigin(request);
    const admin = await requireAdmin("orders"),
      input = z
        .object({
          id: z.string(),
          reason: z.string().trim().min(1).max(1000),
          confirmed: z.literal(true),
        })
        .strict()
        .parse(await readJson(request));
    await mutateState((s) => {
      const r = s.verifiedFriendships.find((r) => r.id === input.id);
      if (!r) throw new Error("Saved friendship not found");
      const before = { ...r },
        stamp = new Date().toISOString(),
        customer = s.customerAccounts.find(
          (c) => c.id === r.customerAccountId,
        )!;
      r.status = "REVOKED";
      r.note = input.reason;
      r.updatedAt = stamp;
      for (const o of s.orders.filter(
        (o) =>
          o.sellerAccountId === r.sellerEpicAccountId &&
          identityKey(o.epicUsername, o.customerRegion) ===
            customer.identityKey &&
          !["COMPLETED", "CANCELLED", "REFUNDED"].includes(o.status),
      )) {
        const f = activeFriendship(s, o);
        if (!f) continue;
        f.status = "REPLACED";
        f.updatedAt = stamp;
        s.friendshipRequests.push({
          ...f,
          id: crypto.randomUUID(),
          status: "NOT_SENT",
          sentAt: null,
          estimatedEligibleAt: null,
          verifiedAt: null,
          createdAt: stamp,
          updatedAt: stamp,
        });
        const previous = o.status;
        o.friendRequestSentAt = null;
        o.estimatedEligibilityAt = null;
        o.friendshipVerifiedAt = null;
        o.fulfillmentStatus = "WAITING";
        o.status = "WAITING_FOR_CUSTOMER";
        o.updatedAt = stamp;
        s.orderHistory.push({
          id: crypto.randomUUID(),
          orderId: o.id,
          previousStatus: previous,
          newStatus: o.status,
          adminId: admin.id,
          note: "Saved friendship revoked: " + input.reason,
          createdAt: stamp,
        });
      }
      s.auditLogs.push({
        id: crypto.randomUUID(),
        adminId: admin.id,
        action: "revoke-friendship",
        entityType: "verifiedFriendships",
        entityId: r.id,
        beforeJson: before,
        afterJson: r,
        createdAt: stamp,
      });
    });
    return Response.json({ ok: true });
  } catch (e) {
    return apiError(e);
  }
}
