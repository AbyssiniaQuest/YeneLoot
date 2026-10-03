import "server-only";
import { mutateState, readOperationalState } from "@/server/repository";
import {
  epicAuthClient,
  getEpicBotCredentials,
  getResolvedEpicBotCredentials,
} from "./auth-client";
import { getDailyGiftingQuota, type GiftingQuotaStatus } from "./quota-tracker";
import { isCustomerVisibleBot, isLiveSellerAccount } from "@/lib/epic-accounts";

export type FriendshipStatus =
  | "ELIGIBLE"
  | "WAITING_PERIOD"
  | "PENDING_REQUEST"
  | "NOT_FRIENDS"
  | "USER_NOT_FOUND"
  | "SERVICE_UNAVAILABLE";

export type BotFriendshipDetail = {
  botId: string;
  botUsername: string;
  botAccountId?: string;
  status: FriendshipStatus;
  elapsedHours?: number;
  hoursRemaining?: number;
  requestDirection?: "INCOMING" | "OUTGOING";
  autoAccepted?: boolean;
  effectiveSlots: number;
  maxSlots: number;
  nextRecoveryText: string | null;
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
  gifting: GiftingQuotaStatus;
  message?: string;
  bots?: BotFriendshipDetail[];
  bestBot?: BotFriendshipDetail;
  recommendation?: string;
  allBotsUnadded?: boolean;
  hasAnyEligibleBot?: boolean;
};

const REQUIRED_FRIENDSHIP_HOURS = 48;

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

/**
 * Verifies live friendship between customer and YeneLoot Bot and calculates 48-hour eligibility.
 */
export async function checkCustomerFriendship(
  customerEpicUsername: string,
): Promise<FriendshipCheckResult> {
  const state = await readOperationalState();
  const creds = getEpicBotCredentials(state);
  const gifting = await getDailyGiftingQuota();

  // Archived (deleted) accounts never take part; hidden, paused or disabled
  // ones are not offered to customers but may still be used for name lookups.
  const liveBots = state.sellerAccounts.filter(isLiveSellerAccount);
  const activeSellerBots = liveBots.filter(isCustomerVisibleBot);

  const fallbackBotUsername =
    activeSellerBots.find((a) => a.isPrimary)?.displayName ||
    activeSellerBots[0]?.displayName ||
    creds.botUsername ||
    "YeneLootBot";

  // 1. Resolve customer Epic display name (tries every bot's credentials)
  const lookup = await lookupCustomerAccount(customerEpicUsername, [
    ...activeSellerBots.map((a) => a.id),
    ...liveBots.filter((a) => !activeSellerBots.includes(a)).map((a) => a.id),
  ]);
  if (lookup.unavailable) {
    return {
      status: "SERVICE_UNAVAILABLE",
      customerEpicUsername,
      botUsername: fallbackBotUsername,
      botAccountId: creds.accountId,
      gifting,
      message:
        "We could not reach Epic Games to verify your friendship right now. You can still place your order, and our team will confirm the friendship before delivery.",
      bots: [],
      allBotsUnadded: false,
      hasAnyEligibleBot: false,
    };
  }
  const customerAccount = lookup.account;
  if (!customerAccount) {
    return {
      status: "USER_NOT_FOUND",
      customerEpicUsername,
      botUsername: fallbackBotUsername,
      botAccountId: creds.accountId,
      gifting,
      message: "Epic Games account not found. Please double-check the spelling.",
      allBotsUnadded: true,
      hasAnyEligibleBot: false,
    };
  }

  const { accountId: customerId, displayName: canonicalDisplayName } =
    customerAccount;

  // Fallback if live Epic bot credentials are not configured in this environment
  if (!creds.isConfigured) {
    const existing = state.friendshipRequests.find(
      (r) =>
        r.customerEpicUsernameSnapshot.toLowerCase() ===
        customerEpicUsername.trim().toLowerCase(),
    );

    if (existing && existing.sentAt) {
      const sentTime = Date.parse(existing.sentAt);
      const elapsedHours = (Date.now() - sentTime) / (1000 * 60 * 60);
      if (elapsedHours >= REQUIRED_FRIENDSHIP_HOURS) {
        return {
          status: "ELIGIBLE",
          customerEpicUsername: canonicalDisplayName,
          customerAccountId: customerId,
          customerDisplayName: canonicalDisplayName,
          botUsername: existing.sellerDisplayNameSnapshot || fallbackBotUsername,
          elapsedHours: Math.floor(elapsedHours),
          hoursRemaining: 0,
          gifting,
          hasAnyEligibleBot: true,
          allBotsUnadded: false,
        };
      }
      return {
        status: "WAITING_PERIOD",
        customerEpicUsername: canonicalDisplayName,
        customerAccountId: customerId,
        customerDisplayName: canonicalDisplayName,
        botUsername: existing.sellerDisplayNameSnapshot || fallbackBotUsername,
        elapsedHours: Math.floor(elapsedHours),
        hoursRemaining: Math.ceil(REQUIRED_FRIENDSHIP_HOURS - elapsedHours),
        gifting,
        hasAnyEligibleBot: false,
        allBotsUnadded: false,
      };
    }

    return {
      status: "NOT_FRIENDS",
      customerEpicUsername: canonicalDisplayName,
      customerAccountId: customerId,
      customerDisplayName: canonicalDisplayName,
      botUsername: fallbackBotUsername,
      gifting,
      message: "Add this bot account on Epic Games to start the 48-hour gifting timer.",
      allBotsUnadded: true,
      hasAnyEligibleBot: false,
    };
  }

  // 2. Candidate bots: strictly the active, visible accounts accepting orders
  // (isEnabled, status ACTIVE, acceptNewOrders). The built-in env bot is only
  // used when no seller accounts exist at all.
  if (activeSellerBots.length === 0 && liveBots.length > 0) {
    return {
      status: "SERVICE_UNAVAILABLE",
      customerEpicUsername: canonicalDisplayName,
      customerAccountId: customerId,
      customerDisplayName: canonicalDisplayName,
      botUsername: fallbackBotUsername,
      gifting,
      message:
        "Our Epic gifting accounts are not accepting new orders right now. Please check back soon.",
      bots: [],
      allBotsUnadded: false,
      hasAnyEligibleBot: false,
    };
  }

  const botsToEvaluate =
    activeSellerBots.length > 0
      ? activeSellerBots
      : [
          {
            id: "primary-bot",
            label: "Primary Bot",
            displayName: fallbackBotUsername,
            accountReference: creds.accountId,
            epicAccountId: creds.accountId,
            isEnabled: true,
            isActive: true,
            isPrimary: true,
            priority: 1,
            status: "ACTIVE" as const,
            acceptNewOrders: true,
            availableSlots: 5,
            notes: null,
            region: "GLOBAL",
            createdAt: new Date().toISOString(),
            updatedAt: new Date().toISOString(),
            lastCheckedAt: null,
          },
        ];

  // 3. Evaluate live friendship and quota for each bot
  const botDetails: BotFriendshipDetail[] = [];

  for (const bot of botsToEvaluate) {
    const botCreds = await getResolvedEpicBotCredentials(bot.id);
    const targetAccountId =
      bot.epicAccountId ||
      bot.accountReference ||
      (bot.isPrimary || botsToEvaluate.length === 1
        ? creds.accountId
        : botCreds.accountId);
    const botUsername =
      bot.displayName ||
      bot.label ||
      botCreds.botUsername ||
      creds.botUsername ||
      fallbackBotUsername;

    // Calculate effective available slots for this bot, accounting for active in-progress orders
    const pendingOrdersCount = state.orders.filter(
      (o) =>
        o.sellerAccountId === bot.id &&
        o.orderType === "FORTNITE_GIFT" &&
        !["COMPLETED", "CANCELLED", "FAILED", "REFUNDED"].includes(o.status),
    ).length;
    const rawSlots =
      typeof bot.availableSlots === "number" ? bot.availableSlots : 5;
    const effectiveSlots = Math.max(0, rawSlots - pendingOrdersCount);
    const nextRecoveryText = bot.nextRecoveryText || null;

    const hasValidCreds =
      botCreds.isConfigured ||
      (creds.isConfigured &&
        (bot.isPrimary ||
          botsToEvaluate.length === 1 ||
          bot.epicAccountId === creds.accountId));

    if (!hasValidCreds || !targetAccountId) {
      botDetails.push({
        botId: bot.id,
        botUsername,
        botAccountId: targetAccountId || undefined,
        status: "NOT_FRIENDS",
        effectiveSlots,
        maxSlots: 5,
        nextRecoveryText,
        message: `Add ${botUsername} on Epic Games to start the 48-hour gifting timer.`,
      });
      continue;
    }

    try {
      const summaryUrl = `https://friends-public-service-prod.ol.epicgames.com/friends/api/v1/${encodeURIComponent(targetAccountId)}/summary`;
      const response = await epicAuthClient.fetchWithAuth(
        summaryUrl,
        {
          method: "GET",
          cache: "no-store",
        },
        bot.id || targetAccountId,
      );

      if (!response.ok) {
        botDetails.push({
          botId: bot.id,
          botUsername,
          botAccountId: targetAccountId,
          status: "NOT_FRIENDS",
          effectiveSlots,
          maxSlots: 5,
          nextRecoveryText,
          message: `Could not verify friendship with ${botUsername}.`,
        });
        continue;
      }

      const summary: {
        friends?: Array<{ accountId: string; created: string; status?: string }>;
        incoming?: Array<{ accountId: string; created: string; status?: string }>;
        outgoing?: Array<{ accountId: string; created: string; status?: string }>;
      } = await response.json();

      const friendsList = summary.friends || [];
      const incomingList = summary.incoming || [];
      const outgoingList = summary.outgoing || [];

      // A. Already Friends
      const friendRecord = friendsList.find((f) => f.accountId === customerId);
      if (friendRecord) {
        const createdTime = Date.parse(friendRecord.created);
        const now = Date.now();
        const elapsedHours = Number.isFinite(createdTime)
          ? (now - createdTime) / (1000 * 60 * 60)
          : 0;

        if (elapsedHours >= REQUIRED_FRIENDSHIP_HOURS) {
          botDetails.push({
            botId: bot.id,
            botUsername,
            botAccountId: targetAccountId,
            status: "ELIGIBLE",
            elapsedHours: Math.floor(elapsedHours),
            hoursRemaining: 0,
            effectiveSlots,
            maxSlots: 5,
            nextRecoveryText,
            message: `Friends for ${Math.floor(elapsedHours)} hours (48h passed) — Ready for immediate delivery!`,
          });
          continue;
        }

        const hoursRemaining = Math.max(
          1,
          Math.ceil(REQUIRED_FRIENDSHIP_HOURS - elapsedHours),
        );
        botDetails.push({
          botId: bot.id,
          botUsername,
          botAccountId: targetAccountId,
          status: "WAITING_PERIOD",
          elapsedHours: Math.floor(elapsedHours),
          hoursRemaining,
          effectiveSlots,
          maxSlots: 5,
          nextRecoveryText,
          message: `Friends for ${Math.floor(elapsedHours)}h — ${hoursRemaining}h remaining until gifting unlocks.`,
        });
        continue;
      }

      // B. Incoming Friend Request -> Auto-accept
      const incomingRecord = incomingList.find((r) => r.accountId === customerId);
      if (incomingRecord) {
        const accepted = await autoAcceptFriendRequest(targetAccountId, customerId);
        if (accepted) {
          botDetails.push({
            botId: bot.id,
            botUsername,
            botAccountId: targetAccountId,
            status: "WAITING_PERIOD",
            elapsedHours: 0,
            hoursRemaining: REQUIRED_FRIENDSHIP_HOURS,
            autoAccepted: true,
            effectiveSlots,
            maxSlots: 5,
            nextRecoveryText,
            message: "Friend request automatically accepted! The 48-hour gifting timer has started.",
          });
          continue;
        }
        botDetails.push({
          botId: bot.id,
          botUsername,
          botAccountId: targetAccountId,
          status: "PENDING_REQUEST",
          requestDirection: "INCOMING",
          effectiveSlots,
          maxSlots: 5,
          nextRecoveryText,
          message: "Friend request received. We are accepting it now.",
        });
        continue;
      }

      // C. Outgoing Friend Request
      const outgoingRecord = outgoingList.find((r) => r.accountId === customerId);
      if (outgoingRecord) {
        botDetails.push({
          botId: bot.id,
          botUsername,
          botAccountId: targetAccountId,
          status: "PENDING_REQUEST",
          requestDirection: "OUTGOING",
          effectiveSlots,
          maxSlots: 5,
          nextRecoveryText,
          message: `Friend request sent to your Epic account from ${botUsername}. Please accept it in Fortnite or Epic Games Launcher.`,
        });
        continue;
      }

      // D. Not Friends
      botDetails.push({
        botId: bot.id,
        botUsername,
        botAccountId: targetAccountId,
        status: "NOT_FRIENDS",
        effectiveSlots,
        maxSlots: 5,
        nextRecoveryText,
        message: `Not friends yet. Please send a friend request to ${botUsername} on Epic Games.`,
      });
    } catch {
      botDetails.push({
        botId: bot.id,
        botUsername,
        botAccountId: targetAccountId,
        status: "NOT_FRIENDS",
        effectiveSlots,
        maxSlots: 5,
        nextRecoveryText,
        message: `Could not verify friendship with ${botUsername}.`,
      });
    }
  }

  // 4. Select Best Bot
  const eligibleWithSlots = botDetails.filter(
    (b) => b.status === "ELIGIBLE" && b.effectiveSlots > 0,
  );
  const eligibleZeroSlots = botDetails.filter(
    (b) => b.status === "ELIGIBLE" && b.effectiveSlots === 0,
  );
  const waitingBots = botDetails.filter((b) => b.status === "WAITING_PERIOD");
  const pendingBots = botDetails.filter((b) => b.status === "PENDING_REQUEST");

  let bestBot: BotFriendshipDetail;
  if (eligibleWithSlots.length > 0) {
    eligibleWithSlots.sort((a, b) => b.effectiveSlots - a.effectiveSlots);
    bestBot = eligibleWithSlots[0];
  } else if (eligibleZeroSlots.length > 0) {
    bestBot = eligibleZeroSlots[0];
  } else if (waitingBots.length > 0) {
    waitingBots.sort(
      (a, b) => (a.hoursRemaining ?? 48) - (b.hoursRemaining ?? 48),
    );
    bestBot = waitingBots[0];
  } else if (pendingBots.length > 0) {
    bestBot = pendingBots[0];
  } else {
    bestBot = botDetails[0];
  }

  // 5. Formulate Messaging and Recommendation adhering to 48h Epic policy
  let message = bestBot.message || "";
  let recommendation: string | undefined = undefined;

  const hasAnyEligibleBot = botDetails.some((b) => b.status === "ELIGIBLE");
  const allBotsUnadded = botDetails.every((b) => b.status === "NOT_FRIENDS");

  if (bestBot.status === "ELIGIBLE") {
    if (bestBot.effectiveSlots > 0) {
      message = `You are already friends with ${bestBot.botUsername}! Your order can be delivered immediately.`;
      const unadded = botDetails.filter(
        (b) => b.botId !== bestBot.botId && b.status === "NOT_FRIENDS",
      );
      if (unadded.length > 0) {
        const unaddedNames = unadded.map((b) => b.botUsername).join(", ");
        recommendation = `Tip: Also send a friend request to ${unaddedNames} now. A backup account protects you from daily gift-slot limits on future orders.`;
      }
    } else {
      // Best bot is eligible, but has 0 slots left today!
      const recoveryText =
        bestBot.nextRecoveryText ||
        (gifting.nextAvailableSlotInHours
          ? `in approx. ${gifting.nextAvailableSlotInHours}h`
          : "soon");
      message = `Today's instant gifting slots for ${bestBot.botUsername} are full (${recoveryText}). You can place your order now, and delivery will queue automatically once the daily reset clears.`;

      // Check if other bots have slots, but customer has not added them
      const otherBotsWithSlots = botDetails.filter(
        (b) =>
          b.botId !== bestBot.botId &&
          b.effectiveSlots > 0 &&
          b.status !== "ELIGIBLE",
      );
      if (otherBotsWithSlots.length > 0) {
        const otherNames = otherBotsWithSlots
          .map((b) => b.botUsername)
          .join(", ");
        recommendation = `Note: ${otherNames} currently has available gift slots, but you have not added them on Epic Games yet. Because Epic Games enforces a mandatory 48-hour friendship waiting period for new friends, adding ${otherNames} now will not provide instant delivery today, but adding them now will prepare you for instant delivery on future orders.`;
      }
    }
  } else if (bestBot.status === "WAITING_PERIOD") {
    message = `Friends with ${bestBot.botUsername} for ${bestBot.elapsedHours ?? 0}h — ${bestBot.hoursRemaining ?? 48}h remaining until gifting unlocks.`;
    const unadded = botDetails.filter(
      (b) => b.botId !== bestBot.botId && b.status === "NOT_FRIENDS",
    );
    if (unadded.length > 0) {
      const unaddedNames = unadded.map((b) => b.botUsername).join(", ");
      recommendation = `Tip: Also add ${unaddedNames} on Epic Games now so their 48-hour timers run simultaneously.`;
    }
  } else if (bestBot.status === "PENDING_REQUEST") {
    message = `Friend request pending with ${bestBot.botUsername} (${bestBot.requestDirection === "OUTGOING" ? "sent to your account" : "received"}). Please accept it in Fortnite or Epic Games Launcher.`;
  } else {
    // All or best bot is NOT_FRIENDS
    const names = botDetails.map((b) => b.botUsername).join(" or ");
    message = `Not friends yet. Send a friend request to ${names} on Epic Games to begin the 48-hour gifting countdown.`;
    recommendation = `Send a friend request to ${names} on Epic Games.`;
  }

  // Adjust gifting quota to reflect best bot
  let nextHours = gifting.nextAvailableSlotInHours;
  if ((!nextHours || nextHours <= 0) && bestBot.effectiveSlots === 0) {
    const matchingBot = state.sellerAccounts.find((a) => a.id === bestBot.botId);
    const nextResetMs = matchingBot?.activeGifts?.reduce(
      (min, g) => (!min || g.resetsAtMs < min ? g.resetsAtMs : min),
      0,
    );
    if (nextResetMs && nextResetMs > Date.now()) {
      nextHours = Math.max(1, Math.ceil((nextResetMs - Date.now()) / (1000 * 60 * 60)));
    } else {
      const tomorrowUtc = new Date();
      tomorrowUtc.setUTCHours(24, 0, 0, 0);
      nextHours = Math.max(1, Math.ceil((tomorrowUtc.getTime() - Date.now()) / (1000 * 60 * 60)));
    }
  }

  const adjustedGifting: GiftingQuotaStatus = {
    ...gifting,
    giftingAvailable: bestBot.effectiveSlots > 0,
    remainingSlots: bestBot.effectiveSlots,
    nextAvailableSlotInHours: nextHours ?? null,
  };

  return {
    status: bestBot.status,
    customerEpicUsername: canonicalDisplayName,
    customerAccountId: customerId,
    customerDisplayName: canonicalDisplayName,
    botUsername: bestBot.botUsername,
    botAccountId: bestBot.botAccountId,
    elapsedHours: bestBot.elapsedHours,
    hoursRemaining: bestBot.hoursRemaining,
    requestDirection: bestBot.requestDirection,
    autoAccepted: bestBot.autoAccepted,
    gifting: adjustedGifting,
    message,
    bots: botDetails,
    bestBot,
    recommendation,
    allBotsUnadded,
    hasAnyEligibleBot,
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
  const botUsername = account?.displayName || creds.botUsername || "Epic Bot";

  if (!botAccountId) {
    throw new Error(
      `No connected Epic Bot account found${sellerAccountId ? ` for "${sellerAccountId}"` : ""}. Please connect an Epic Bot account first.`,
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

