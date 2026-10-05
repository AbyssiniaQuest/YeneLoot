import "server-only";
import { mutateState, readOperationalState } from "@/server/repository";
import {
  epicAuthClient,
  getEpicBotCredentials,
  getResolvedEpicBotCredentials,
} from "./auth-client";
import { isCustomerVisibleBot, isLiveSellerAccount } from "@/lib/epic-accounts";
import type { State } from "@/lib/types";
import {
  GIFT_DAILY_LIMIT,
  earliestGiftTime,
  giftWaitHours,
  reservedGifts,
} from "@/lib/gift-schedule";
import { formatEthiopianResetTime } from "@/lib/epic-workflow";
import type {
  FriendshipVerdict,
  PublicBotFriendship,
  PublicFriendshipCheck,
} from "@/lib/friendship-check";

export type FriendshipStatus = FriendshipVerdict;

// Internal, per-bot result. The quota fields below are also sent to the
// checkout (see toPublicFriendshipCheck) so it never says "Ready" for a bot that
// has no gifting slot left today. Epic account ids never leave the server.
export type BotFriendshipDetail = {
  botId: string;
  botUsername: string;
  botAccountId?: string;
  status: FriendshipStatus;
  elapsedHours?: number;
  hoursRemaining?: number;
  requestDirection?: "INCOMING" | "OUTGOING";
  autoAccepted?: boolean;
  // Gifts this bot can still send today (rolling 24h), out of `maxSlots`.
  effectiveSlots: number;
  maxSlots: number;
  // No slot is free right now (nothing left, or the rolling window is full).
  isFull: boolean;
  // "Next slot recovers at 14:30 (in 5h 20m)" / "Tomorrow at 2:30 PM EAT" /
  // "5h 20m". All null while a slot is free.
  nextRecoveryText: string | null;
  nextResetFormatted: string | null;
  nextSlotOpensIn: string | null;
  // Friends for 48h+ AND this bot has capacity to start delivering now.
  deliveryReady: boolean;
  // Size of the bot's friends list as Epic just reported it (server only).
  epicFriendsCount?: number;
  message?: string;
};

export type FriendshipCheckResult = {
  status: FriendshipStatus;
  customerEpicUsername: string;
  customerAccountId?: string;
  customerDisplayName?: string;
  botUsername: string;
  botAccountId?: string;
  elapsedHours?: number;
  hoursRemaining?: number;
  requestDirection?: "INCOMING" | "OUTGOING";
  autoAccepted?: boolean;
  deliveryReady: boolean;
  message?: string;
  bots?: BotFriendshipDetail[];
  bestBot?: BotFriendshipDetail;
  allBotsUnadded?: boolean;
  hasAnyEligibleBot?: boolean;
  // When this lookup ran, and whether Epic itself answered it (false only in
  // environments with no Epic bot connected).
  checkedAt: string;
  live: boolean;
  // Hours of friendship Epic (and the store setting) require before gifting.
  requiredHours: number;
};

const DEFAULT_BOT_SLOTS = GIFT_DAILY_LIMIT;
// A slow Epic endpoint must never leave a shopper staring at a spinner.
const EPIC_REQUEST_TIMEOUT_MS = 8000;

/**
 * Resolves a customer's Epic Games display name to their canonical Account ID.
 */
export async function resolveEpicAccount(
  username: string,
  targetAccountIdentifier?: string,
): Promise<{ accountId: string; displayName: string } | null> {
  const trimmed = username.trim();
  if (!trimmed) return null;

  const url = `https://account-public-service-prod.ol.epicgames.com/account/api/public/account/displayName/${encodeURIComponent(trimmed)}`;

  try {
    const response = await epicAuthClient.fetchWithAuth(
      url,
      {
        method: "GET",
        cache: "no-store",
        signal: AbortSignal.timeout(EPIC_REQUEST_TIMEOUT_MS),
      },
      targetAccountIdentifier,
    );

    if (response.status === 404) {
      return null;
    }

    if (!response.ok) {
      const data = await response.json().catch(() => ({}));
      if (
        data?.errorCode === "errors.com.epicgames.account.account_not_found" ||
        data?.numericErrorCode === 18007
      ) {
        return null;
      }
      throw new Error(`Epic account lookup returned HTTP ${response.status}`);
    }

    const data = await response.json();
    if (!data?.id) return null;

    return {
      accountId: data.id,
      displayName: data.displayName || trimmed,
    };
  } catch (error) {
    if (
      error instanceof Error &&
      error.message.includes("account_not_found")
    ) {
      return null;
    }
    throw error;
  }
}

/**
 * Automatically accepts an incoming friend request from a customer.
 */
export async function autoAcceptFriendRequest(
  botAccountId: string,
  customerAccountId: string,
): Promise<boolean> {
  const url = `https://friends-public-service-prod.ol.epicgames.com/friends/api/v1/${encodeURIComponent(botAccountId)}/friends/${encodeURIComponent(customerAccountId)}`;
  try {
    const response = await epicAuthClient.fetchWithAuth(
      url,
      {
        method: "POST",
        cache: "no-store",
        signal: AbortSignal.timeout(EPIC_REQUEST_TIMEOUT_MS),
      },
      botAccountId,
    );
    return response.ok || response.status === 204;
  } catch {
    return false;
  }
}

/**
 * Resolves a customer's Epic name using each connected bot in turn. A single
 * bot with revoked device credentials must not break the whole check, and a
 * definitive "not found" from Epic is returned as soon as any bot gets one.
 */
async function lookupCustomerAccount(
  username: string,
  botIds: string[],
): Promise<
  | { unavailable: false; account: { accountId: string; displayName: string } | null }
  | { unavailable: true }
> {
  const attempts: Array<string | undefined> = [...botIds.slice(0, 4), undefined];
  for (const target of attempts) {
    try {
      return {
        unavailable: false,
        account: await resolveEpicAccount(username, target),
      };
    } catch (error) {
      console.warn("Epic customer lookup failed for one bot", {
        target: target ?? "default",
        message: error instanceof Error ? error.message.slice(0, 120) : "error",
      });
    }
  }
  return { unavailable: true };
}

type BotCandidate = {
  id: string;
  label?: string | null;
  displayName?: string | null;
  epicAccountId?: string | null;
  accountReference?: string | null;
  isPrimary?: boolean | null;
  availableSlots?: number | null;
};

type EpicFriendEntry = { accountId: string; created: string; status?: string };

/**
 * Asks Epic, right now, how one bot stands with the customer: friends (and for
 * how long), request waiting on either side, or nothing. An incoming request
 * from the customer is accepted on the spot so the 48-hour timer starts the
 * moment they type their name. Anything Epic cannot answer is reported as
 * SERVICE_UNAVAILABLE, never as "not friends".
 */
async function evaluateBot(input: {
  bot: BotCandidate;
  customerId: string;
  state: State;
  creds: ReturnType<typeof getEpicBotCredentials>;
  onlyBot: boolean;
  fallbackBotUsername: string;
  requiredHours: number;
}): Promise<BotFriendshipDetail> {
  const {
    bot,
    customerId,
    state,
    creds,
    onlyBot,
    fallbackBotUsername,
    requiredHours,
  } = input;
  const botCreds = await getResolvedEpicBotCredentials(bot.id);
  const targetAccountId =
    bot.epicAccountId ||
    bot.accountReference ||
    (bot.isPrimary || onlyBot ? creds.accountId : botCreds.accountId);
  const botUsername =
    bot.displayName ||
    bot.label ||
    botCreds.botUsername ||
    creds.botUsername ||
    fallbackBotUsername;

  // Capacity: gifts the bot sent in the last 24h (Epic's own history plus this
  // site's records) and the slots held by paid orders still waiting for delivery.
  const nowMs = Date.now();
  const held = reservedGifts(state, bot.id, nowMs).all;
  const slotsInUse = held.filter((t) => t <= nowMs).length;
  const effectiveSlots = Math.max(0, GIFT_DAILY_LIMIT - slotsInUse);
  const nextSlotMs = earliestGiftTime(held, nowMs);
  const isFull = effectiveSlots === 0 || nextSlotMs > nowMs;
  const reset = isFull
    ? formatEthiopianResetTime(nextSlotMs, nowMs, state.settings.timezone)
    : null;
  const nextResetFormatted =
    reset?.formatted.replace(/\s*\([^)]*\)\s*$/, "") ?? null;
  const nextSlotOpensIn = reset?.timeRemaining ?? null;
  const nextRecoveryText = reset
    ? `Next slot recovers at ${new Intl.DateTimeFormat("en-GB", {
        timeZone: state.settings.timezone || "Africa/Addis_Ababa",
        hour: "2-digit",
        minute: "2-digit",
        hour12: false,
      }).format(new Date(nextSlotMs))} (in ${reset.timeRemaining})`
    : null;

  const make = (
    status: FriendshipStatus,
    extra: Partial<BotFriendshipDetail> = {},
  ): BotFriendshipDetail => ({
    botId: bot.id,
    botUsername,
    botAccountId: targetAccountId || undefined,
    status,
    effectiveSlots,
    maxSlots: DEFAULT_BOT_SLOTS,
    isFull,
    nextRecoveryText,
    nextResetFormatted,
    nextSlotOpensIn,
    // Never "ready" for a bot with no free slot.
    deliveryReady: status === "ELIGIBLE" && !isFull,
    ...extra,
  });
  const unavailable = () =>
    make("SERVICE_UNAVAILABLE", {
      message: `We could not verify ${botUsername} right now.`,
    });

  const hasValidCreds =
    botCreds.isConfigured ||
    (creds.isConfigured &&
      (bot.isPrimary || onlyBot || bot.epicAccountId === creds.accountId));
  if (!hasValidCreds || !targetAccountId) return unavailable();

  try {
    const response = await epicAuthClient.fetchWithAuth(
      `https://friends-public-service-prod.ol.epicgames.com/friends/api/v1/${encodeURIComponent(targetAccountId)}/summary`,
      {
        method: "GET",
        cache: "no-store",
        signal: AbortSignal.timeout(EPIC_REQUEST_TIMEOUT_MS),
      },
      bot.id || targetAccountId,
    );
    if (!response.ok) return unavailable();

    const summary: {
      friends?: EpicFriendEntry[];
      incoming?: EpicFriendEntry[];
      outgoing?: EpicFriendEntry[];
    } = await response.json();

    // A. Already friends: the 48-hour clock runs from when Epic made them so.
    const same = (id?: string) =>
      typeof id === "string" && id.toLowerCase() === customerId.toLowerCase();
    const epicFriendsCount = (summary.friends || []).length;
    const friendRecord = (summary.friends || []).find((f) => same(f.accountId));
    if (friendRecord) {
      const createdTime = Date.parse(friendRecord.created);
      const elapsedHours = Number.isFinite(createdTime)
        ? Math.max(0, (Date.now() - createdTime) / 3600000)
        : 0;
      if (elapsedHours >= requiredHours)
        return make("ELIGIBLE", {
          elapsedHours: Math.floor(elapsedHours),
          hoursRemaining: 0,
          message: `Friends for ${Math.floor(elapsedHours)} hours (${requiredHours}h passed).`,
        });
      const hoursRemaining = Math.max(
        1,
        Math.ceil(requiredHours - elapsedHours),
      );
      return make("WAITING_PERIOD", {
        elapsedHours: Math.floor(elapsedHours),
        hoursRemaining,
        message: `Friends for ${Math.floor(elapsedHours)}h — ${hoursRemaining}h remaining until gifting unlocks.`,
      });
    }

    // B. The customer already asked to be friends: accept it right now.
    if ((summary.incoming || []).some((r) => same(r.accountId))) {
      if (await autoAcceptFriendRequest(targetAccountId, customerId))
        return make("WAITING_PERIOD", {
          epicFriendsCount,
          elapsedHours: 0,
          hoursRemaining: requiredHours,
          autoAccepted: true,
          message: `Friend request detected and accepted! The ${requiredHours}-hour cooldown has started.`,
        });
      return make("PENDING_REQUEST", {
        requestDirection: "INCOMING",
        message: `We received your friend request to ${botUsername} and are accepting it now.`,
      });
    }

    // C. We asked them: the customer has to accept on Epic's side.
    if ((summary.outgoing || []).some((r) => same(r.accountId)))
      return make("PENDING_REQUEST", {
        requestDirection: "OUTGOING",
        message: `${botUsername} sent you a friend request. Accept it in Fortnite or Epic Games Launcher.`,
      });

    // D. Nothing between them yet.
    return make("NOT_FRIENDS", {
      message: `Not friends yet. Please add ${botUsername} on Epic Games.`,
    });
  } catch (error) {
    console.warn("Epic friendship lookup failed for one bot", {
      bot: bot.id,
      message: error instanceof Error ? error.message.slice(0, 120) : "error",
    });
    return unavailable();
  }
}

const NO_BOT_ADDED_MESSAGE =
  "Not friends yet with our Epic accounts. Please add our Epic account above to start.";

/**
 * Live friendship check for a customer: every call asks Epic itself (account
 * lookup + each bot's friends summary), accepts any request the customer has
 * already sent, and works out eligibility from that fresh answer. Nothing here
 * depends on an admin having pressed "Sync".
 *
 * `includeBotId` lets an existing order be verified against the bot it is
 * assigned to even if that bot has since been hidden from new customers.
 */
export async function checkCustomerFriendship(
  customerEpicUsername: string,
  options: { includeBotId?: string | null } = {},
): Promise<FriendshipCheckResult> {
  const state = await readOperationalState();
  const creds = getEpicBotCredentials(state);
  const checkedAt = new Date().toISOString();
  const requiredHours = giftWaitHours(state.settings);

  // Archived (deleted) accounts never take part; hidden, paused or disabled
  // ones are not offered to customers but may still be used for name lookups.
  const liveBots = state.sellerAccounts.filter(isLiveSellerAccount);
  const activeSellerBots = liveBots.filter(isCustomerVisibleBot);
  const assignedBot = options.includeBotId
    ? liveBots.find(
        (a) => a.id === options.includeBotId && !activeSellerBots.includes(a),
      )
    : undefined;
  const candidateBots = assignedBot
    ? [...activeSellerBots, assignedBot]
    : activeSellerBots;

  const fallbackBotUsername =
    activeSellerBots.find((a) => a.isPrimary)?.displayName ||
    activeSellerBots[0]?.displayName ||
    creds.botUsername ||
    "YeneLootBot";

  // "Live" means at least one bot account (its own saved device credentials, or
  // the environment's) can ask Epic. Saved records are only a last resort when
  // none can; they are never used just because the environment variables are empty.
  let liveCreds = creds.isConfigured;
  if (!liveCreds && candidateBots.length > 0)
    liveCreds = (
      await Promise.all(
        candidateBots.map((a) => getResolvedEpicBotCredentials(a.id)),
      )
    ).some((c) => c.isConfigured);

  const unusable = (
    status: "SERVICE_UNAVAILABLE" | "USER_NOT_FOUND",
    message: string,
    customer?: { accountId: string; displayName: string },
  ): FriendshipCheckResult => ({
    status,
    customerEpicUsername: customer?.displayName ?? customerEpicUsername,
    customerAccountId: customer?.accountId,
    customerDisplayName: customer?.displayName,
    botUsername: fallbackBotUsername,
    botAccountId: creds.accountId,
    deliveryReady: false,
    message,
    bots: [],
    allBotsUnadded: status === "USER_NOT_FOUND",
    hasAnyEligibleBot: false,
    checkedAt,
    live: liveCreds,
    requiredHours,
  });

  // 1. Resolve the customer's Epic display name (tries every bot's credentials)
  const lookup = await lookupCustomerAccount(customerEpicUsername, [
    ...candidateBots.map((a) => a.id),
    ...liveBots.filter((a) => !candidateBots.includes(a)).map((a) => a.id),
  ]);
  if (lookup.unavailable)
    return unusable(
      "SERVICE_UNAVAILABLE",
      "We could not reach Epic Games to verify your friendship right now. You can still place your order, and our team will confirm the friendship before delivery.",
    );
  const customerAccount = lookup.account;
  if (!customerAccount)
    return unusable(
      "USER_NOT_FOUND",
      "Epic Games account not found. Please double-check the spelling.",
    );

  const { accountId: customerId, displayName: canonicalDisplayName } =
    customerAccount;

  // Fallback only when no bot account can reach Epic at all
  if (!liveCreds) {
    const existing = state.friendshipRequests.find(
      (r) =>
        r.customerEpicUsernameSnapshot.toLowerCase() ===
        customerEpicUsername.trim().toLowerCase(),
    );
    const common = {
      customerEpicUsername: canonicalDisplayName,
      customerAccountId: customerId,
      customerDisplayName: canonicalDisplayName,
      checkedAt,
      live: false,
      requiredHours,
    };

    if (existing && existing.sentAt) {
      const sentTime = Date.parse(existing.sentAt);
      const elapsedHours = (Date.now() - sentTime) / (1000 * 60 * 60);
      const botUsername = existing.sellerDisplayNameSnapshot || fallbackBotUsername;
      if (elapsedHours >= requiredHours) {
        return {
          ...common,
          status: "ELIGIBLE",
          botUsername,
          elapsedHours: Math.floor(elapsedHours),
          hoursRemaining: 0,
          // Saved records cannot tell whether a gifting slot is free today.
          deliveryReady: false,
          hasAnyEligibleBot: true,
          allBotsUnadded: false,
        };
      }
      return {
        ...common,
        status: "WAITING_PERIOD",
        botUsername,
        elapsedHours: Math.floor(elapsedHours),
        hoursRemaining: Math.ceil(requiredHours - elapsedHours),
        deliveryReady: false,
        hasAnyEligibleBot: false,
        allBotsUnadded: false,
      };
    }

    return {
      ...common,
      status: "NOT_FRIENDS",
      botUsername: fallbackBotUsername,
      deliveryReady: false,
      message: NO_BOT_ADDED_MESSAGE,
      allBotsUnadded: true,
      hasAnyEligibleBot: false,
    };
  }

  // 2. Candidate bots: strictly the active, visible accounts accepting orders
  // (isEnabled, status ACTIVE, acceptNewOrders). The built-in env bot is only
  // used when no seller accounts exist at all.
  if (candidateBots.length === 0 && liveBots.length > 0)
    return unusable(
      "SERVICE_UNAVAILABLE",
      "Our Epic gifting accounts are not accepting new orders right now. Please check back soon.",
      customerAccount,
    );

  const botsToEvaluate: BotCandidate[] =
    candidateBots.length > 0
      ? candidateBots
      : [
          {
            id: "primary-bot",
            label: "Primary Epic account",
            displayName: fallbackBotUsername,
            accountReference: creds.accountId,
            epicAccountId: creds.accountId,
            isPrimary: true,
            availableSlots: DEFAULT_BOT_SLOTS,
          },
        ];

  // 3. Ask Epic about every bot at the same time, so a customer with several
  // bots waits for the slowest one, not for all of them in turn.
  const botDetails = await Promise.all(
    botsToEvaluate.map((bot) =>
      evaluateBot({
        bot,
        customerId,
        state,
        creds,
        onlyBot: botsToEvaluate.length === 1,
        fallbackBotUsername,
        requiredHours,
      }),
    ),
  );

  // The customer's request was accepted just now, so the bot has one more
  // friend: keep the admin panel's numbers in step with what Epic reports.
  const acceptedNow = botDetails.filter((b) => b.autoAccepted);
  if (acceptedNow.length > 0) {
    try {
      await mutateState((s) => {
        for (const b of acceptedNow) {
          const target = s.sellerAccounts.find((a) => a.id === b.botId);
          if (!target) continue;
          target.friendsCount =
            (b.epicFriendsCount ?? target.friendsCount ?? 0) + 1;
          target.lastCheckedAt = checkedAt;
          target.updatedAt = checkedAt;
        }
      });
    } catch (error) {
      console.warn("Could not record accepted friend request", {
        message: error instanceof Error ? error.message.slice(0, 120) : "error",
      });
    }
  }

  // 4. Pick the bot to show first: a friend who can deliver now, then any other
  // friend, then the shortest wait, then a pending request, then "not added".
  const byStatus = (status: FriendshipStatus) =>
    botDetails.filter((b) => b.status === status);
  const eligible = byStatus("ELIGIBLE").sort(
    (a, b) =>
      Number(b.deliveryReady) - Number(a.deliveryReady) ||
      b.effectiveSlots - a.effectiveSlots,
  );
  const waiting = byStatus("WAITING_PERIOD").sort(
    (a, b) =>
      (a.hoursRemaining ?? requiredHours) - (b.hoursRemaining ?? requiredHours),
  );
  const bestBot =
    eligible[0] ??
    waiting[0] ??
    byStatus("PENDING_REQUEST")[0] ??
    byStatus("NOT_FRIENDS")[0] ??
    botDetails[0];

  // 5. One verdict. If some bot could not be checked and none of the others
  // shows a friendship, we cannot honestly tell the customer "not friends".
  const anyUnavailable = botDetails.some((b) => b.status === "SERVICE_UNAVAILABLE");
  const status: FriendshipStatus =
    (bestBot.status === "NOT_FRIENDS" && anyUnavailable) ||
    bestBot.status === "SERVICE_UNAVAILABLE"
      ? "SERVICE_UNAVAILABLE"
      : bestBot.status;

  let message: string;
  if (status === "ELIGIBLE")
    message = bestBot.deliveryReady
      ? `You are friends with ${bestBot.botUsername}! Ready for delivery once your payment is verified.`
      : `You are friends with ${bestBot.botUsername}, but its daily gifting quota (${bestBot.maxSlots}/${bestBot.maxSlots}) is currently reached. Your order will be delivered ${bestBot.nextResetFormatted ?? "soon"} when the next slot recovers.`;
  else if (status === "WAITING_PERIOD")
    message = bestBot.autoAccepted
      ? `Friend request detected and accepted! ${requiredHours}h cooldown started.`
      : `Friends with ${bestBot.botUsername} for ${bestBot.elapsedHours ?? 0}h — ${bestBot.hoursRemaining ?? requiredHours}h remaining until gifting unlocks.`;
  else if (status === "PENDING_REQUEST")
    message =
      bestBot.requestDirection === "OUTGOING"
        ? `${bestBot.botUsername} sent you a friend request. Accept it in Fortnite or Epic Games Launcher to start the ${requiredHours}-hour countdown.`
        : `We received your friend request to ${bestBot.botUsername} and are accepting it now.`;
  else if (status === "NOT_FRIENDS") message = NO_BOT_ADDED_MESSAGE;
  else
    message =
      "We could not verify our Epic accounts right now. You can still place your order, and our team will confirm the friendship before delivery.";

  return {
    status,
    customerEpicUsername: canonicalDisplayName,
    customerAccountId: customerId,
    customerDisplayName: canonicalDisplayName,
    botUsername: bestBot.botUsername,
    botAccountId: bestBot.botAccountId,
    elapsedHours: bestBot.elapsedHours,
    hoursRemaining: bestBot.hoursRemaining,
    requestDirection: bestBot.requestDirection,
    autoAccepted: bestBot.autoAccepted,
    deliveryReady: status === "ELIGIBLE" && bestBot.deliveryReady,
    message,
    bots: botDetails,
    bestBot,
    allBotsUnadded: botDetails.every((b) => b.status === "NOT_FRIENDS"),
    hasAnyEligibleBot: botDetails.some((b) => b.status === "ELIGIBLE"),
    checkedAt,
    live: true,
    requiredHours,
  };
}

const publicBot = (b: BotFriendshipDetail): PublicBotFriendship => ({
  botId: b.botId,
  botUsername: b.botUsername,
  status: b.status,
  elapsedHours: b.elapsedHours,
  hoursRemaining: b.hoursRemaining,
  requestDirection: b.requestDirection,
  autoAccepted: b.autoAccepted,
  deliveryReady: b.deliveryReady,
  effectiveSlots: b.effectiveSlots,
  maxSlots: b.maxSlots,
  isFull: b.isFull,
  nextRecoveryText: b.nextRecoveryText,
  nextResetFormatted: b.nextResetFormatted,
  nextSlotOpensIn: b.nextSlotOpensIn,
  message: b.message,
});

/**
 * What a shopper's browser may receive: statuses, wait times and each bot's
 * gifting quota (so checkout never says "Ready" for a bot with no free slot).
 * Epic account ids and every other internal counter stay on the server.
 */
export function toPublicFriendshipCheck(
  result: FriendshipCheckResult,
): PublicFriendshipCheck {
  return {
    status: result.status,
    customerEpicUsername: result.customerEpicUsername,
    customerDisplayName: result.customerDisplayName,
    botUsername: result.botUsername,
    elapsedHours: result.elapsedHours,
    hoursRemaining: result.hoursRemaining,
    requestDirection: result.requestDirection,
    autoAccepted: result.autoAccepted,
    deliveryReady: result.deliveryReady,
    message: result.message,
    bots: result.bots?.map(publicBot),
    bestBot: result.bestBot ? publicBot(result.bestBot) : undefined,
    checkedAt: result.checkedAt,
    live: result.live,
    requiredHours: result.requiredHours,
  };
}

/**
 * Syncs the friends list for an account, auto-accepts all incoming friend requests,
 * and updates `lastCheckedAt` on the seller account.
 */
export async function syncAccountFriendList(sellerAccountId?: string): Promise<{
  friendsCount: number;
  acceptedCount: number;
  syncedAt: string;
  botUsername: string;
}> {
  const state = await readOperationalState();
  const liveAccounts = state.sellerAccounts.filter(isLiveSellerAccount);
  const account = sellerAccountId
    ? liveAccounts.find(
        (a) =>
          a.id === sellerAccountId ||
          a.epicAccountId === sellerAccountId ||
          a.accountReference === sellerAccountId ||
          a.displayName.toLowerCase() === sellerAccountId.toLowerCase(),
      )
    : liveAccounts.find(
        (a) =>
          a.isPrimary &&
          a.isEnabled &&
          (a.epicAccountId || a.accountReference),
      ) ||
      liveAccounts.find(
        (a) => a.isEnabled && (a.epicAccountId || a.accountReference),
      ) ||
      liveAccounts.find((a) => a.epicAccountId || a.accountReference);

  const creds = await getResolvedEpicBotCredentials(
    account?.id || sellerAccountId,
  );
  const botAccountId =
    account?.epicAccountId || account?.accountReference || creds.accountId;
  const botUsername = account?.displayName || creds.botUsername || "Epic account";

  if (!botAccountId) {
    throw new Error(
      `No connected Epic account found${sellerAccountId ? ` for "${sellerAccountId}"` : ""}. Please connect an Epic account first.`,
    );
  }

  const summaryUrl = `https://friends-public-service-prod.ol.epicgames.com/friends/api/v1/${encodeURIComponent(botAccountId)}/summary`;
  const response = await epicAuthClient.fetchWithAuth(
    summaryUrl,
    {
      method: "GET",
      cache: "no-store",
    },
    account?.id || botAccountId,
  );

  if (!response.ok) {
    const errorText = await response.text().catch(() => "");
    throw new Error(
      `Epic friendship service returned HTTP ${response.status}: ${errorText.slice(0, 150)}`,
    );
  }

  const summary = await response.json();
  const friendsCount = Array.isArray(summary?.friends) ? summary.friends.length : 0;
  const incoming = Array.isArray(summary?.incoming) ? summary.incoming : [];
  let acceptedCount = 0;

  for (const req of incoming) {
    if (req?.accountId) {
      const accepted = await autoAcceptFriendRequest(botAccountId, req.accountId);
      if (accepted) acceptedCount++;
    }
  }

  const effectiveFriendsCount = friendsCount + acceptedCount;
  const syncedAt = new Date().toISOString();

  await mutateState((s) => {
    const target = s.sellerAccounts.find(
      (a) =>
        isLiveSellerAccount(a) &&
        ((account && a.id === account.id) ||
          (sellerAccountId && a.id === sellerAccountId) ||
          (botAccountId &&
            (a.epicAccountId === botAccountId ||
              a.accountReference === botAccountId))),
    );
    if (target) {
      target.friendsCount = effectiveFriendsCount;
      target.lastCheckedAt = syncedAt;
      target.updatedAt = syncedAt;
    }
  });

  return {
    friendsCount: effectiveFriendsCount,
    acceptedCount,
    syncedAt,
    botUsername,
  };
}

