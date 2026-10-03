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
) {
  return (
    s.sellerAccounts
      .filter((a) => sellerAvailable(a, order.customerRegion))
      .map((account) => ({
        account,
        metrics: sellerMetrics(s, account.id, now),
      }))
      .sort(
        (a, b) =>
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
export function verifyFriendship(s: State, o: Order, now = new Date()) {
  const r = activeFriendship(s, o);
  if (!r?.sentAt || !r.estimatedEligibleAt)
    throw new Error(
      "Record the customer’s request for the assigned account first",
    );
  if (Date.parse(r.estimatedEligibleAt) > now.getTime())
    throw new Error("The estimated waiting period has not elapsed");
  r.verifiedAt = now.toISOString();
  r.status = "VERIFIED";
  r.updatedAt = r.verifiedAt;
  o.friendshipVerifiedAt = r.verifiedAt;
  o.fulfillmentStatus = o.paymentStatus === "VERIFIED" ? "READY" : "NOT_READY";
  o.status = o.paymentStatus === "VERIFIED" ? "QUEUED" : "PAYMENT_PENDING";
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
  const ROLLING_WINDOW_MS = 24 * 60 * 60 * 1000;
  const recentGifts: Array<{ orderId: string; giftedAt: string }> = [];

  for (const g of s.giftFulfillments) {
    if (g.sellerAccountId === sellerAccountId) {
      const t = Date.parse(g.giftedAt);
      if (Number.isFinite(t) && nowMs - t < ROLLING_WINDOW_MS) {
        recentGifts.push({ orderId: g.orderId, giftedAt: g.giftedAt });
      }
    }
  }

  for (const o of s.orders) {
    if (
      o.sellerAccountId === sellerAccountId &&
      o.orderType === "FORTNITE_GIFT" &&
      !recentGifts.some((r) => r.orderId === o.id) &&
      !["CANCELLED", "FAILED", "REFUNDED"].includes(o.status)
    ) {
      const completedTime = o.completedAt ? Date.parse(o.completedAt) : NaN;
      const createdTime = Date.parse(o.createdAt);
      const effectiveTime = Number.isFinite(completedTime)
        ? completedTime
        : createdTime;
      if (
        Number.isFinite(effectiveTime) &&
        nowMs - effectiveTime < ROLLING_WINDOW_MS
      ) {
        recentGifts.push({
          orderId: o.id,
          giftedAt: new Date(effectiveTime).toISOString(),
        });
      }
    }
  }

  recentGifts.sort((a, b) => Date.parse(a.giftedAt) - Date.parse(b.giftedAt));

  const maxSlots = 5;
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

