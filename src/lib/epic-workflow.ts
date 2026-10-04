const randomUUID = () => crypto.randomUUID();
import type {
  State,
  Order,
  OrderType,
  FulfillmentMode,
  SellerAccount,
} from "./types";
import type { GamingIdentityPlatform, RequirementFlags } from "./epic-types";
import { defaultFlags } from "./epic-defaults";
import {
  GIFT_DAILY_LIMIT,
  GIFT_WINDOW_MS,
  botHasSlotNow,
  itemAvailability,
  reservedGifts,
} from "./gift-schedule";

export function productRequirements(
  s: State,
  type: OrderType,
  id: string,
  mode: FulfillmentMode,
) {
  const candidates = s.requirementConfigs.filter(
    (r) =>
      r.isEnabled &&
      (r.productType === "ALL" || r.productType === type) &&
      (!r.productId || r.productId === id) &&
      (!r.fulfillmentMode || r.fulfillmentMode === mode),
  );
  const score = (r: (typeof candidates)[number]) =>
    (r.productId ? 8 : 0) +
    (r.productType !== "ALL" ? 2 : 0) +
    (r.fulfillmentMode ? 4 : 0);
  candidates.sort(
    (a, b) =>
      score(b) - score(a) ||
      b.updatedAt.localeCompare(a.updatedAt) ||
      a.id.localeCompare(b.id),
  );
  const fallback = {
    ...defaultFlags,
    requireFriendRequest: mode === "EPIC_GIFT",
    requireFriendshipWait: mode === "EPIC_GIFT",
    showGiftingWarning: mode === "EPIC_GIFT",
  };
  const config = candidates[0];
  const flags = Object.fromEntries(
    Object.keys(defaultFlags).map((key) => [
      key,
      config?.[key as keyof RequirementFlags] ??
        fallback[key as keyof RequirementFlags],
    ]),
  ) as RequirementFlags;
  // An Epic gift must always identify the recipient independently of linked accounts.
  const gameProvider =
    type === "GAME"
      ? s.platforms.find(
          (p) => p.id === s.games.find((g) => g.id === id)?.platformId,
        )
      : undefined;
  if (
    mode === "EPIC_GIFT" ||
    type === "FORTNITE_GIFT" ||
    (type === "GAME" && gameProvider?.code.toUpperCase() === "EPIC")
  )
    flags.requireEpicUsername = true;
  else if (type === "GAME" && gameProvider && !config?.productId)
    flags.requireEpicUsername = false;
  if (type === "VBUCKS_SERVICE") {
    flags.requireEpicUsername = false;
    flags.requireFriendRequest = false;
    flags.requireFriendshipWait = false;
    flags.showGiftingWarning = false;
  }
  flags.requireTelegramUsername = false;
  return { ...flags, configId: config?.id ?? null };
}
export function allowedIdentity(
  p: GamingIdentityPlatform,
  r: RequirementFlags,
) {
  if (p.code === "EPIC") return true;
  if (!p.isEnabled) return false;
  if (p.code === "PLAYSTATION") return r.allowPlayStationUsername;
  if (p.code === "XBOX") return r.allowXboxUsername;
  if (p.code === "NINTENDO") return r.allowNintendoUsername;
  return r.allowAdditionalPlatformIdentities;
}
export function sellerAvailable(a: SellerAccount, region: string | null) {
  return (
    a.isEnabled &&
    !a.isHidden &&
    !a.isDeleted &&
    a.status === "ACTIVE" &&
    a.acceptNewOrders &&
    (!a.region ||
      a.region.toUpperCase() === "GLOBAL" ||
      !region ||
      a.region.toUpperCase() === region.toUpperCase())
  );
}
export function sellerMetrics(s: State, id: string, now = new Date()) {
  const orders = s.orders.filter((o) => o.sellerAccountId === id);
  const open = orders.filter(
    (o) => !["COMPLETED", "CANCELLED", "REFUNDED", "FAILED"].includes(o.status),
  );
  const gifts = s.giftFulfillments.filter((g) => g.sellerAccountId === id);
  const date = (value: string) =>
    new Intl.DateTimeFormat("en-CA", {
      timeZone: s.settings.timezone,
      year: "numeric",
      month: "2-digit",
      day: "2-digit",
    }).format(new Date(value));
  return {
    assigned: orders.length,
    workload: open.length,
    waiting: open.filter((o) => !o.friendshipVerifiedAt).length,
    ready: open.filter(
      (o) => o.friendshipVerifiedAt && o.paymentStatus === "VERIFIED",
    ).length,
    completedToday: gifts.filter(
      (g) => date(g.giftedAt) === date(now.toISOString()),
    ).length,
    recentGifts: gifts.filter(
      (g) => Date.parse(g.giftedAt) >= now.getTime() - 86400000,
    ).length,
    lastUsed:
      [
        ...gifts.map((g) => g.giftedAt),
        ...s.sellerAssignments
          .filter((a) => a.newSellerAccountId === id)
          .map((a) => a.createdAt),
      ]
        .sort()
        .at(-1) ?? null,
  };
}
export function suggestSellerEpicAccount(
  s: State,
  order: Pick<Order, "customerRegion">,
  now = new Date(),
  orderType?: OrderType,
) {
  // A bot that is out of gifts today can still be added as a friend (the 48h
  // clock does not depend on gift slots), so it stays a candidate. For Item
  // Shop gifts the bots that can send right now simply rank first.
  const gift = orderType === "FORTNITE_GIFT",
    nowMs = now.getTime();
  return (
    s.sellerAccounts
      .filter((a) => sellerAvailable(a, order.customerRegion))
      .map((account) => ({
        account,
        metrics: sellerMetrics(s, account.id, now),
        hasSlot: gift ? botHasSlotNow(s, account.id, nowMs) : true,
      }))
      .sort(
        (a, b) =>
          Number(b.hasSlot) - Number(a.hasSlot) ||
          a.metrics.workload - b.metrics.workload ||
          a.metrics.recentGifts - b.metrics.recentGifts ||
          b.account.priority - a.account.priority ||
          Number(b.account.isPrimary) - Number(a.account.isPrimary) ||
          a.account.id.localeCompare(b.account.id),
      )[0]?.account ?? null
  );
}
export const activeFriendship = (s: State, o: Order) =>
  s.friendshipRequests.find(
    (r) =>
      r.orderId === o.id &&
      r.sellerEpicAccountId === o.sellerAccountId &&
      r.status !== "REPLACED",
  );
export const orderRequirements = (s: State, o: Order) => {
  const r = s.orderRequirements.find((r) => r.orderId === o.id);
  if (!r)
    throw new Error("Order requirements are unavailable. Contact the store.");
  return r;
};
export function assignSeller(
  s: State,
  o: Order,
  id: string,
  adminId: string | null,
  reason: string,
  confirmed: boolean,
  now = new Date(),
) {
  if (!orderRequirements(s, o).requireFriendRequest)
    throw new Error("This order does not require a seller account");
  const account = s.sellerAccounts.find((a) => a.id === id);
  if (!account || !sellerAvailable(account, o.customerRegion))
    throw new Error(
      "Choose an enabled, active seller accepting orders for this region",
    );
  if (o.sellerAccountId === id) return;
  if (o.sellerAccountId && (!confirmed || !reason.trim()))
    throw new Error(
      "Confirm the account change and provide a reason. The customer must add the new account and the waiting period will restart.",
    );
  const timestamp = now.toISOString(),
    previous = o.sellerAccountId;
  s.friendshipRequests
    .filter((r) => r.orderId === o.id && r.status !== "REPLACED")
    .forEach((r) => {
      r.status = "REPLACED";
      r.updatedAt = timestamp;
    });
  s.sellerAssignments.push({
    id: randomUUID(),
    orderId: o.id,
    previousSellerAccountId: previous,
    newSellerAccountId: id,
    changedByAdminId: adminId,
    reason: reason.trim() || "Initial assignment",
    createdAt: timestamp,
  });
  s.friendshipRequests.push({
    id: randomUUID(),
    orderId: o.id,
    sellerEpicAccountId: id,
    customerEpicUsernameSnapshot: o.epicUsername,
    sellerDisplayNameSnapshot: account.displayName,
    sentAt: null,
    estimatedEligibleAt: null,
    verifiedAt: null,
    status: "NOT_SENT",
    createdAt: timestamp,
    updatedAt: timestamp,
  });
  o.sellerAccountId = id;
  o.friendRequestSentAt = null;
  o.estimatedEligibilityAt = null;
  o.friendshipVerifiedAt = null;
  o.fulfillmentStatus = "WAITING";
  o.status = "WAITING_FOR_CUSTOMER";
  o.updatedAt = timestamp;
}
export function recordFriendship(
  s: State,
  o: Order,
  input: {
    sellerAccountId: string;
    friendshipId: string;
    sentAt: string;
    confirmed: boolean;
  },
  now = new Date(),
  previouslyVerified = false,
) {
  const r = activeFriendship(s, o),
    requirements = orderRequirements(s, o);
  if (
    !requirements.requireFriendRequest ||
    !r ||
    input.sellerAccountId !== r.sellerEpicAccountId ||
    input.friendshipId !== r.id
  )
    throw new Error(
      "Your assigned account has changed. Refresh this page and follow the new instructions.",
    );
  if (["COMPLETED", "CANCELLED", "REFUNDED", "FAILED"].includes(o.status))
    throw new Error("This order is closed");
  if (!input.confirmed)
    throw new Error("Confirm that you sent the friend request");
  if (r.sentAt)
    throw new Error(
      "A friend request is already recorded. Contact the store to correct it.",
    );
  const sent = Date.parse(input.sentAt);
  if (
    !Number.isFinite(sent) ||
    sent > now.getTime() + 5000 ||
    (!previouslyVerified && sent < now.getTime() - 365 * 86400000)
  )
    throw new Error(
      "Enter a valid past friend request time within the last year",
    );
  r.sentAt = new Date(Math.min(sent, now.getTime())).toISOString();
  r.estimatedEligibleAt = new Date(
    Date.parse(r.sentAt) +
      (requirements.requireFriendshipWait
        ? requirements.friendshipWaitHours
        : 0) *
        3600000,
  ).toISOString();
  r.status =
    Date.parse(r.estimatedEligibleAt) > now.getTime()
      ? "WAITING"
      : "READY_FOR_CHECK";
  r.updatedAt = now.toISOString();
  o.friendRequestSentAt = r.sentAt;
  o.estimatedEligibilityAt = r.estimatedEligibleAt;
  o.friendshipVerifiedAt = null;
  o.fulfillmentStatus = "WAITING";
  o.status =
    r.status === "WAITING"
      ? "WAITING_FOR_FRIENDSHIP"
      : "READY_FOR_VERIFICATION";
  o.updatedAt = r.updatedAt;
}
/**
 * Written to the order's admin notes when a customer says they sent the friend
 * request but Epic could not be asked. Their claimed time is only a note: the
 * waiting period counts from when they confirmed. Such an order cannot be
 * verified until Epic confirms the friendship, or staff verify it by hand and
 * explain how in a note.
 */
export const UNVERIFIED_FRIENDSHIP_MARKER = "[UNVERIFIED FRIENDSHIP]";
const MANUAL_VERIFY_MARKER = "[FRIENDSHIP VERIFIED MANUALLY]";
export const isUnverifiedFriendship = (o: Pick<Order, "adminNotes">) =>
  (o.adminNotes ?? "").includes(UNVERIFIED_FRIENDSHIP_MARKER);
const withoutLines = (text: string, marker: string) =>
  text
    .split("\n")
    .filter((line) => !line.startsWith(marker))
    .join("\n");

/**
 * The customer confirmed a friend request but Epic gave no ELIGIBLE or
 * WAITING_PERIOD answer, so their time cannot be trusted. Record the request
 * as sent now (the wait runs from now), keep it WAITING whatever the claimed
 * time was, and keep the claim as an admin note only.
 */
export function recordUnverifiedFriendship(
  s: State,
  o: Order,
  input: {
    sellerAccountId: string;
    friendshipId: string;
    sentAt: string;
    confirmed: boolean;
  },
  now = new Date(),
) {
  const claimed = Date.parse(input.sentAt);
  if (
    !Number.isFinite(claimed) ||
    claimed > now.getTime() + 5000 ||
    claimed < now.getTime() - 365 * 86400000
  )
    throw new Error(
      "Enter a valid past friend request time within the last year",
    );
  recordFriendship(s, o, { ...input, sentAt: now.toISOString() }, now);
  const r = activeFriendship(s, o)!;
  r.status = "WAITING";
  o.status = "WAITING_FOR_FRIENDSHIP";
  addAdminNote(
    o,
    `${UNVERIFIED_FRIENDSHIP_MARKER} Epic could not confirm this friend request. The customer says it was sent ${new Date(claimed).toISOString()}; that time was not used. The wait counts from ${r.sentAt}. Re-check with Epic, or verify manually and add a note.`,
  );
}

/**
 * A live Epic answer arrived for a friendship that was only claimed: use
 * Epic's own age for the request and drop the unverified marker.
 */
export function confirmUnverifiedFriendship(
  s: State,
  o: Order,
  epicSentAt: string,
  now = new Date(),
) {
  const r = activeFriendship(s, o),
    requirements = orderRequirements(s, o);
  if (!r?.sentAt || !isUnverifiedFriendship(o))
    throw new Error("This friendship does not need an Epic re-check");
  if (["COMPLETED", "CANCELLED", "REFUNDED", "FAILED"].includes(o.status))
    throw new Error("This order is closed");
  const sent = Math.min(Date.parse(epicSentAt), now.getTime());
  if (!Number.isFinite(sent)) throw new Error("Epic returned an invalid time");
  r.sentAt = new Date(sent).toISOString();
  r.estimatedEligibleAt = new Date(
    sent +
      (requirements.requireFriendshipWait
        ? requirements.friendshipWaitHours
        : 0) *
        3600000,
  ).toISOString();
  r.status =
    Date.parse(r.estimatedEligibleAt) > now.getTime()
      ? "WAITING"
      : "READY_FOR_CHECK";
  r.updatedAt = now.toISOString();
  o.friendRequestSentAt = r.sentAt;
  o.estimatedEligibilityAt = r.estimatedEligibleAt;
  o.status =
    r.status === "WAITING"
      ? "WAITING_FOR_FRIENDSHIP"
      : "READY_FOR_VERIFICATION";
  o.adminNotes = withoutLines(o.adminNotes, UNVERIFIED_FRIENDSHIP_MARKER);
  o.updatedAt = r.updatedAt;
}

/**
 * Marks the friendship verified. `options.note` is the staff member's note:
 * required when the friendship was only claimed by the customer (Epic never
 * confirmed it). Automatic verification (a live Epic answer) needs no note.
 */
export function verifyFriendship(
  s: State,
  o: Order,
  now = new Date(),
  options: { note?: string } = {},
) {
  const r = activeFriendship(s, o);
  if (!r?.sentAt || !r.estimatedEligibleAt)
    throw new Error(
      "Record the customer’s request for the assigned account first",
    );
  if (Date.parse(r.estimatedEligibleAt) > now.getTime())
    throw new Error("The estimated waiting period has not elapsed");
  if (isUnverifiedFriendship(o)) {
    // The admin note box is pre-filled with the existing notes, so only lines
    // that were actually added count as the explanation.
    const prior = new Set(o.adminNotes.split("\n").map((l) => l.trim()));
    const added = withoutLines(options.note ?? "", UNVERIFIED_FRIENDSHIP_MARKER)
      .split("\n")
      .map((l) => l.trim())
      .filter((l) => l && !prior.has(l));
    if (!added.length)
      throw new Error(
        "Epic could not confirm this friendship. Add a note explaining how you verified it (for example, you saw the friend in the Epic account) before verifying manually.",
      );
    addAdminNote(o, `${MANUAL_VERIFY_MARKER} ${added.join(" ")}`);
  }
  r.verifiedAt = now.toISOString();
  r.status = "VERIFIED";
  r.updatedAt = r.verifiedAt;
  o.friendshipVerifiedAt = r.verifiedAt;
  // A paid order normally moves straight to the delivery queue. If its Item
  // Shop item has left the shop meanwhile, it must not slide into the queue
  // unseen: it stays paid, gets a note, and shows up under Problems.
  const itemLeft =
    o.orderType === "FORTNITE_GIFT" &&
    o.paymentStatus === "VERIFIED" &&
    itemAvailability(s, o.productId, now).gone;
  if (itemLeft) addAdminNote(o, ITEM_LEFT_NOTE);
  o.fulfillmentStatus =
    o.paymentStatus === "VERIFIED" && !itemLeft ? "READY" : "NOT_READY";
  o.status = itemLeft
    ? "PAID"
    : o.paymentStatus === "VERIFIED"
      ? "QUEUED"
      : "PAYMENT_PENDING";
}
export const ITEM_LEFT_NOTE =
  "[ITEM LEFT SHOP] This Fortnite item is no longer in the Item Shop. Confirm it can still be gifted, or refund the customer, before fulfillment.";
/** Appends a line to an order's admin notes once. */
export function addAdminNote(o: Order, line: string) {
  if (o.adminNotes.includes(line)) return;
  o.adminNotes = o.adminNotes ? `${o.adminNotes}\n${line}` : line;
}
export function canProceedToPayment(s: State, o: Order) {
  const approval = s.orderApprovals.find((a) => a.orderId === o.id);
  if (
    approval?.status !== "APPROVED" ||
    (approval.expiresAt &&
      Date.parse(approval.expiresAt) < Date.now() &&
      o.paymentStatus !== "VERIFIED")
  )
    return false;
  return (
    !orderRequirements(s, o).requireFriendRequest ||
    Boolean(activeFriendship(s, o)?.sentAt)
  );
}
export function orderMatchesSearch(s: State, o: Order, query: string) {
  const values = [
    o.orderNumber,
    o.epicUsername,
    o.telegramUsername,
    o.supportTelegramUsernameSnapshot ?? "",
    o.phone ?? "",
    ...s.gamingIdentities
      .filter((i) => i.orderId === o.id)
      .map((i) => i.username),
    ...s.friendshipRequests
      .filter((r) => r.orderId === o.id)
      .map((r) => r.sellerDisplayNameSnapshot),
    s.sellerAccounts.find((a) => a.id === o.sellerAccountId)?.displayName ?? "",
  ];
  return values.some((v) =>
    v.toLowerCase().includes(query.trim().toLowerCase()),
  );
}

export type GiftingSlot = {
  slotNumber: number;
  isAvailable: boolean;
  orderNumber?: string;
  orderId?: string;
  giftedAt?: string;
  resetsAt?: string;
  resetsAtFormatted?: string;
  timeRemainingFormatted?: string;
  hoursRemaining?: number;
};

export type AccountGiftingQuota = {
  sellerAccountId: string;
  maxSlots: number;
  usedSlots: number;
  remainingSlots: number;
  isFull: boolean;
  nextResetFormatted: string | null;
  nextRecoveryText: string | null;
  slots: GiftingSlot[];
};

export function formatEthiopianResetTime(
  resetsAtMs: number,
  nowMs: number,
  timezone = "Africa/Addis_Ababa",
): {
  formatted: string;
  timeRemaining: string;
  hoursRemaining: number;
} {
  const diffMs = resetsAtMs - nowMs;
  if (diffMs <= 0) {
    return {
      formatted: "Available now",
      timeRemaining: "now",
      hoursRemaining: 0,
    };
  }

  const totalMins = Math.ceil(diffMs / 60000);
  const hours = Math.floor(totalMins / 60);
  const mins = totalMins % 60;
  const timeRemaining = hours > 0 ? `${hours}h ${mins}m` : `${mins}m`;

  const nowDate = new Date(nowMs);
  const resetsAtDate = new Date(resetsAtMs);

  const nowEatDay = new Intl.DateTimeFormat("en-CA", {
    timeZone: timezone,
    year: "numeric",
    month: "2-digit",
    day: "2-digit",
  }).format(nowDate);

  const resetEatDay = new Intl.DateTimeFormat("en-CA", {
    timeZone: timezone,
    year: "numeric",
    month: "2-digit",
    day: "2-digit",
  }).format(resetsAtDate);

  const timeStr = new Intl.DateTimeFormat("en-US", {
    timeZone: timezone,
    hour: "numeric",
    minute: "2-digit",
    hour12: true,
  }).format(resetsAtDate);

  const tomorrowDate = new Date(nowMs + 86400000);
  const tomorrowEatDay = new Intl.DateTimeFormat("en-CA", {
    timeZone: timezone,
    year: "numeric",
    month: "2-digit",
    day: "2-digit",
  }).format(tomorrowDate);

  let prefix = "";
  if (resetEatDay === nowEatDay) {
    prefix = "Today at";
  } else if (resetEatDay === tomorrowEatDay) {
    prefix = "Tomorrow at";
  } else {
    const monthDay = new Intl.DateTimeFormat("en-US", {
      timeZone: timezone,
      month: "short",
      day: "numeric",
    }).format(resetsAtDate);
    prefix = `${monthDay} at`;
  }

  return {
    formatted: `${prefix} ${timeStr} EAT (${timeRemaining})`,
    timeRemaining,
    hoursRemaining: Math.ceil(diffMs / 3600000),
  };
}

export function getAccountGiftingSlots(
  s: State,
  sellerAccountId: string,
  now = new Date(),
): AccountGiftingQuota {
  const nowMs = now.getTime();
  const ROLLING_WINDOW_MS = GIFT_WINDOW_MS;
  const recentGifts: Array<{ orderId: string; giftedAt: string }> = [];

  // Gifts actually sent. Game gifts are not Item Shop gifts and do not use the
  // bot's Fortnite allowance.
  for (const g of s.giftFulfillments ?? []) {
    if (g.sellerAccountId !== sellerAccountId) continue;
    const order = (s.orders ?? []).find((o) => o.id === g.orderId);
    if (order && order.orderType !== "FORTNITE_GIFT") continue;
    const t = Date.parse(g.giftedAt);
    if (Number.isFinite(t) && nowMs - t < ROLLING_WINDOW_MS)
      recentGifts.push({ orderId: g.orderId, giftedAt: g.giftedAt });
  }

  // A slot is held only by an order whose payment is verified, from the moment
  // its gift is due. Unpaid orders never take a slot.
  for (const held of reservedGifts(s, sellerAccountId, nowMs).placed)
    if (
      held.atMs <= nowMs &&
      !recentGifts.some((r) => r.orderId === held.orderId)
    )
      recentGifts.push({
        orderId: held.orderId,
        giftedAt: new Date(held.atMs).toISOString(),
      });

  recentGifts.sort((a, b) => Date.parse(a.giftedAt) - Date.parse(b.giftedAt));

  const maxSlots = GIFT_DAILY_LIMIT;
  const usedCount = Math.min(maxSlots, recentGifts.length);
  const remainingSlots = Math.max(0, maxSlots - usedCount);
  const slots: GiftingSlot[] = [];

  for (let i = 0; i < maxSlots; i++) {
    const slotNumber = i + 1;
    if (i < usedCount) {
      const gift = recentGifts[i];
      const matchingOrder = s.orders.find((o) => o.id === gift.orderId);
      const giftTimeMs = Date.parse(gift.giftedAt);
      const resetsAtMs = giftTimeMs + ROLLING_WINDOW_MS;
      const resetInfo = formatEthiopianResetTime(
        resetsAtMs,
        nowMs,
        s.settings.timezone,
      );

      slots.push({
        slotNumber,
        isAvailable: false,
        orderId: gift.orderId,
        orderNumber: matchingOrder?.orderNumber,
        giftedAt: gift.giftedAt,
        resetsAt: new Date(resetsAtMs).toISOString(),
        resetsAtFormatted: resetInfo.formatted,
        timeRemainingFormatted: resetInfo.timeRemaining,
        hoursRemaining: resetInfo.hoursRemaining,
      });
    } else {
      slots.push({
        slotNumber,
        isAvailable: true,
        resetsAtFormatted: "Available now",
        timeRemainingFormatted: "now",
        hoursRemaining: 0,
      });
    }
  }

  const nextReset = slots.find((sl) => !sl.isAvailable);
  let nextRecoveryText: string | null = null;
  if (nextReset?.resetsAt) {
    const resetDate = new Date(nextReset.resetsAt);
    const timeStr = new Intl.DateTimeFormat("en-GB", {
      timeZone: s.settings.timezone || "Africa/Addis_Ababa",
      hour: "2-digit",
      minute: "2-digit",
      hour12: false,
    }).format(resetDate);
    const countdown = nextReset.timeRemainingFormatted || "shortly";
    nextRecoveryText = `Next slot recovers at ${timeStr} (in ${countdown})`;
  }

  return {
    sellerAccountId,
    maxSlots,
    usedSlots: usedCount,
    remainingSlots,
    isFull: remainingSlots === 0,
    nextResetFormatted: nextReset?.resetsAtFormatted ?? null,
    nextRecoveryText,
    slots,
  };
}

