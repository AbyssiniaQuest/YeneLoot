import { cookies } from "next/headers";
import { currentCustomer } from "@/server/customer-auth";
import { syncOrderConversation } from "@/lib/portal-workflow";
import { randomUUID } from "node:crypto";
import { z } from "zod";
import { assertOrigin } from "@/server/auth";
import {
  consumeRateLimit,
  mutateState,
  readOperationalState,
} from "@/server/repository";
import { tokenHash } from "@/lib/orders";
import { recordFriendship, verifyFriendship } from "@/lib/epic-workflow";
import { apiError, readJson } from "@/server/http";
import { getEpicBotCredentials } from "@/server/epic/auth-client";
import { checkCustomerFriendship } from "@/server/epic/friends-service";

export async function POST(
  request: Request,
  { params }: { params: Promise<{ id: string }> },
) {
  try {
    assertOrigin(request);
    const { id } = await params,
      token = (await cookies()).get(`yl-order-${id}`)?.value;
    const customer = await currentCustomer();
    if (!token && !customer) throw new Error("Unauthorized");
    const input = z
      .object({
        sellerAccountId: z.string().max(200),
        friendshipId: z.string().max(200),
        confirmed: z.boolean(),
        sentAt: z.iso.datetime({ offset: true }),
      })
      .strict()
      .parse(await readJson(request));
    await consumeRateLimit(`friendship:${id}`, 10, 3600000);

    const state = await readOperationalState();
    const existingOrder = state.orders.find(
      (o) =>
        o.id === id &&
        (o.customerId
          ? o.customerId === customer?.id
          : Boolean(token && o.accessTokenHash === tokenHash(token))),
    );
    if (!existingOrder) throw new Error("Unauthorized");

    const creds = getEpicBotCredentials(state);
    let verifiedSentAt = input.sentAt;
    let autoVerified = false;

    // Verify live with Epic Games bot if configured
    if (creds.isConfigured && existingOrder.epicUsername) {
      // Judge the friendship with the bot this order is assigned to, not with
      // whichever of our bots the customer happens to be friends with: a gift
      // can only be sent from the assigned account.
      const assignedId = existingOrder.sellerAccountId;
      const live = await checkCustomerFriendship(existingOrder.epicUsername, {
        includeBotId: assignedId,
      });
      const assigned = assignedId
        ? live.bots?.find((b) => b.botId === assignedId)
        : undefined;
      const check = assigned
        ? {
            status: assigned.status,
            botUsername: assigned.botUsername,
            elapsedHours: assigned.elapsedHours,
          }
        : live;
      if (check.status === "USER_NOT_FOUND") {
        return Response.json(
          {
            error: `Epic Games account "${existingOrder.epicUsername}" was not found. Please double-check your Epic username.`,
          },
          { status: 400 },
        );
      }
      if (check.status === "NOT_FRIENDS") {
        return Response.json(
          {
            error: `We could not find a friend request from "${existingOrder.epicUsername}" to "${check.botUsername}". Please add "${check.botUsername}" on Epic Games / Fortnite first, then click confirm.`,
          },
          { status: 400 },
        );
      }
      if (check.status === "ELIGIBLE" || check.status === "WAITING_PERIOD") {
        autoVerified = check.status === "ELIGIBLE";
        // Epic's own friendship age replaces whatever time the customer typed,
        // including 0h for a request we accepted a moment ago (otherwise a
        // made-up earlier time would skip the 48-hour wait). Capped just under
        // the one-year limit recordFriendship accepts, for long-time friends.
        verifiedSentAt = new Date(
          Date.now() -
            Math.min(check.elapsedHours ?? 0, 364 * 24) * 3600000,
        ).toISOString();
      }
    }

    await mutateState((s) => {
      const o = s.orders.find(
        (o) =>
          o.id === id &&
          (o.customerId
            ? o.customerId === customer?.id
            : Boolean(token && o.accessTokenHash === tokenHash(token))),
      );
      if (!o) throw new Error("Unauthorized");
      const previous = o.status;
      const before = structuredClone(o);
      recordFriendship(s, o, { ...input, sentAt: verifiedSentAt });
      // Epic itself confirmed the friendship is old enough, so the order moves
      // on exactly as if staff had verified it (queued when already paid).
      if (autoVerified) verifyFriendship(s, o);
      syncOrderConversation(
        s,
        o,
        before,
        autoVerified ? "automatic" : "manual",
      );
      s.orderHistory.push({
        id: randomUUID(),
        orderId: id,
        previousStatus: previous,
        newStatus: o.status,
        adminId: customer?.id || "guest",
        note: autoVerified
          ? "Customer confirmed friend request; Epic 48h eligibility verified automatically by Epic Bot"
          : "Customer confirmed friend request for the assigned Epic account; awaiting manual verification",
        createdAt: o.updatedAt,
      });
    });
    return Response.json(
      { ok: true },
      { headers: { "Cache-Control": "no-store" } },
    );
  } catch (e) {
    return apiError(e);
  }
}

