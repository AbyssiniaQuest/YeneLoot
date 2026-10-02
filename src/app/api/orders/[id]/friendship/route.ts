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
import { activeFriendship, recordFriendship } from "@/lib/epic-workflow";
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
      const check = await checkCustomerFriendship(existingOrder.epicUsername);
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
      if (check.status === "ELIGIBLE") {
        autoVerified = true;
        if (typeof check.elapsedHours === "number" && check.elapsedHours > 0) {
          verifiedSentAt = new Date(
            Date.now() - check.elapsedHours * 3600000,
          ).toISOString();
        }
      } else if (check.status === "WAITING_PERIOD") {
        if (typeof check.elapsedHours === "number" && check.elapsedHours > 0) {
          verifiedSentAt = new Date(
            Date.now() - check.elapsedHours * 3600000,
          ).toISOString();
        }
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
      if (autoVerified) {
        o.friendshipVerifiedAt = new Date().toISOString();
        const r = activeFriendship(s, o);
        if (r) {
          r.verifiedAt = o.friendshipVerifiedAt;
          r.status = "VERIFIED";
        }
      }
      syncOrderConversation(s, o, before);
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

