import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import {
  EpicAuthClient,
  getEpicBotCredentials,
  exchangeAuthCodeForDeviceAuth,
  EPIC_AUTH_CLIENTS,
  revokeEpicDeviceAuth,
} from "../src/server/epic/auth-client";
import {
  encryptCredential,
  isEncryptedCredential,
} from "../src/server/epic/credential-vault";
import {
  checkCustomerFriendship,
  toPublicFriendshipCheck,
} from "../src/server/epic/friends-service";
import { mutateState, readOperationalState } from "../src/server/repository";
import { getAccountGiftingSlots } from "../src/lib/epic-workflow";

describe("Epic Permanent Auth Client (device_auth & self-healing)", () => {
  const origEnv = { ...process.env };

  beforeEach(() => {
    process.env.EPIC_BOT_ACCOUNT_ID = "bot-account-123";
    process.env.EPIC_BOT_DEVICE_ID = "bot-device-456";
    process.env.EPIC_BOT_SECRET = "bot-secret-789";
  });

  afterEach(() => {
    process.env = { ...origEnv };
    vi.unstubAllGlobals();
  });

  it("reads permanent credentials from environment variables", () => {
    const creds = getEpicBotCredentials();
    expect(creds.isConfigured).toBe(true);
    expect(creds.accountId).toBe("bot-account-123");
    expect(creds.deviceId).toBe("bot-device-456");
    expect(creds.secret).toBe("bot-secret-789");
  });

  it("authenticates via device_auth and caches token for subsequent calls", async () => {
    const client = new EpicAuthClient();
    const fetchMock = vi.fn().mockResolvedValue(
      Response.json({
        access_token: "mock-access-token-1",
        token_type: "bearer",
        expires_in: 28800,
        account_id: "bot-account-123",
      }),
    );
    vi.stubGlobal("fetch", fetchMock);

    const token1 = await client.getAccessToken();
    expect(token1).toBe("mock-access-token-1");
    expect(fetchMock).toHaveBeenCalledTimes(1);

    // Call again - should hit in-memory cache without extra fetch
    const token2 = await client.getAccessToken();
    expect(token2).toBe("mock-access-token-1");
    expect(fetchMock).toHaveBeenCalledTimes(1);
  });

  it("self-heals automatically when receiving HTTP 401 by acquiring a fresh token and retrying", async () => {
    const client = new EpicAuthClient();
    let authCount = 0;
    let apiCount = 0;

    const fetchMock = vi.fn().mockImplementation((url: string) => {
      if (url.includes("/account/api/oauth/token")) {
        authCount++;
        return Promise.resolve(
          Response.json({
            access_token: `token-version-${authCount}`,
            expires_in: 28800,
            account_id: "bot-account-123",
          }),
        );
      }
      // Target API call
      apiCount++;
      if (apiCount === 1) {
        // First attempt fails with 401 Expired
        return Promise.resolve(new Response("Unauthorized", { status: 401 }));
      }
      // Retry succeeds
      return Promise.resolve(Response.json({ success: true }));
    });

    vi.stubGlobal("fetch", fetchMock);

    const response = await client.fetchWithAuth("https://api.epicgames.com/test-endpoint");
    expect(response.status).toBe(200);
    const data = await response.json();
    expect(data.success).toBe(true);

    // Auth should be called twice (initial + self-heal refresh)
    expect(authCount).toBe(2);
    // Target endpoint should be called twice (failed attempt + retry)
    expect(apiCount).toBe(2);
  });
});

describe("Epic Live Friendship & 48-Hour Policy Verification", () => {
  const origEnv = { ...process.env };

  beforeEach(() => {
    process.env.EPIC_BOT_ACCOUNT_ID = "bot-account-123";
    process.env.EPIC_BOT_DEVICE_ID = "bot-device-456";
    process.env.EPIC_BOT_SECRET = "bot-secret-789";
  });

  afterEach(() => {
    process.env = { ...origEnv };
    vi.unstubAllGlobals();
  });

  // Two customer-visible bots, "AbyQuest" (bot-account-123) and "AQ Support"
  // (bot-b-id), with the given daily capacity; every other account is hidden.
  async function setUpTwoBots(
    slotsA: number,
    slotsB: number,
    recoveryA: string | null = null,
  ) {
    await mutateState((s) => {
      for (const a of s.sellerAccounts) {
        if (a.id !== "test-sync-bot" && a.id !== "bot-account-b")
          a.isHidden = true;
      }
      const botA = s.sellerAccounts.find((a) => a.id === "test-sync-bot");
      if (botA) {
        botA.displayName = "AbyQuest";
        botA.availableSlots = slotsA;
        botA.nextRecoveryText = recoveryA;
        botA.epicAccountId = "bot-account-123";
        botA.isHidden = false;
        botA.isEnabled = true;
        botA.acceptNewOrders = true;
      }
      let botB = s.sellerAccounts.find((a) => a.id === "bot-account-b");
      if (!botB) {
        botB = {
          id: "bot-account-b",
          label: "Secondary Bot",
          displayName: "AQ Support",
          epicAccountId: "bot-b-id",
          accountReference: "bot-b-id",
          deviceId: "dev-b",
          secret: "sec-b",
          isEnabled: true,
          isActive: true,
          isPrimary: false,
          priority: 5,
          status: "ACTIVE" as const,
          acceptNewOrders: true,
          availableSlots: slotsB,
          nextRecoveryText: null,
          notes: JSON.stringify({ deviceId: "dev-b", secret: "sec-b", epicAccountId: "bot-b-id" }),
          region: "GLOBAL",
          createdAt: new Date().toISOString(),
          updatedAt: new Date().toISOString(),
          lastCheckedAt: new Date().toISOString(),
        } as (typeof s.sellerAccounts)[number];
        s.sellerAccounts.push(botB);
      }
      botB.displayName = "AQ Support";
      botB.availableSlots = slotsB;
      botB.isHidden = false;
      botB.isEnabled = true;
      botB.isDeleted = false;
      botB.status = "ACTIVE";
      botB.acceptNewOrders = true;
    });
  }

  // Epic mock: the customer plus one summary per bot, and a log of requests.
  function mockEpic(summaries: Record<string, unknown | number>, accepts: string[] = []) {
    const calls: string[] = [];
    const fetchMock = vi.fn().mockImplementation((url: string, init?: RequestInit) => {
      const u = String(url);
      calls.push(`${init?.method ?? "GET"} ${u}`);
      if (u.includes("/oauth/token"))
        return Promise.resolve(Response.json({ access_token: "tok", expires_in: 28800 }));
      if (u.includes("/displayName/"))
        return Promise.resolve(Response.json({ id: "cust-live", displayName: "LiveGamer" }));
      for (const [botId, body] of Object.entries(summaries)) {
        if (u.includes(`${botId}/friends/cust-live`) && init?.method === "POST") {
          accepts.push(botId);
          return Promise.resolve(new Response(null, { status: 204 }));
        }
        if (u.includes(`${botId}/summary`))
          return Promise.resolve(
            typeof body === "number"
              ? new Response("epic down", { status: body })
              : Response.json(body),
          );
      }
      return Promise.resolve(Response.json({}));
    });
    vi.stubGlobal("fetch", fetchMock);
    return calls;
  }
  const ago = (hours: number) => new Date(Date.now() - hours * 3600000).toISOString();
  const none = { friends: [], incoming: [], outgoing: [] };

  it("identifies non-existent Epic accounts and returns USER_NOT_FOUND", async () => {
    const fetchMock = vi.fn().mockImplementation((url: string) => {
      if (url.includes("/oauth/token")) {
        return Promise.resolve(Response.json({ access_token: "tok", expires_in: 28800 }));
      }
      if (url.includes("/displayName/")) {
        return Promise.resolve(new Response("Not Found", { status: 404 }));
      }
      return Promise.resolve(Response.json({}));
    });
    vi.stubGlobal("fetch", fetchMock);

    const result = await checkCustomerFriendship("UnknownEpicGamer999");
    expect(result.status).toBe("USER_NOT_FOUND");
    expect(result.message).toContain("Epic Games account not found");
  });

  it("evaluates ELIGIBLE when customer has been friends with bot for >= 48 hours", async () => {
    const fiftyHoursAgo = new Date(Date.now() - 50 * 3600000).toISOString();

    const fetchMock = vi.fn().mockImplementation((url: string) => {
      if (url.includes("/oauth/token")) {
        return Promise.resolve(Response.json({ access_token: "tok", expires_in: 28800 }));
      }
      if (url.includes("/displayName/")) {
        return Promise.resolve(Response.json({ id: "cust-acc-1", displayName: "ProGamerET" }));
      }
      if (url.includes("/summary")) {
        return Promise.resolve(
          Response.json({
            friends: [{ accountId: "cust-acc-1", created: fiftyHoursAgo }],
            incoming: [],
            outgoing: [],
          }),
        );
      }
      return Promise.resolve(Response.json({}));
    });
    vi.stubGlobal("fetch", fetchMock);

    const result = await checkCustomerFriendship("ProGamerET");
    expect(result.status).toBe("ELIGIBLE");
    expect(result.hoursRemaining).toBe(0);
    expect(result.elapsedHours).toBeGreaterThanOrEqual(48);
  });

  it("evaluates WAITING_PERIOD with accurate hours remaining when friendship is < 48 hours old", async () => {
    const tenHoursAgo = new Date(Date.now() - 10 * 3600000).toISOString();

    const fetchMock = vi.fn().mockImplementation((url: string) => {
      if (url.includes("/oauth/token")) {
        return Promise.resolve(Response.json({ access_token: "tok", expires_in: 28800 }));
      }
      if (url.includes("/displayName/")) {
        return Promise.resolve(Response.json({ id: "cust-acc-2", displayName: "NewFriendET" }));
      }
      if (url.includes("/summary")) {
        return Promise.resolve(
          Response.json({
            friends: [{ accountId: "cust-acc-2", created: tenHoursAgo }],
            incoming: [],
            outgoing: [],
          }),
        );
      }
      return Promise.resolve(Response.json({}));
    });
    vi.stubGlobal("fetch", fetchMock);

    const result = await checkCustomerFriendship("NewFriendET");
    expect(result.status).toBe("WAITING_PERIOD");
    expect(result.hoursRemaining).toBe(38); // 48 - 10 = 38
    expect(result.elapsedHours).toBe(10);
  });

  it("auto-accepts incoming friend request from customer and initiates 48h waiting period", async () => {
    let accepted = false;

    const fetchMock = vi.fn().mockImplementation((url: string, init?: RequestInit) => {
      if (url.includes("/oauth/token")) {
        return Promise.resolve(Response.json({ access_token: "tok", expires_in: 28800 }));
      }
      if (url.includes("/displayName/")) {
        return Promise.resolve(Response.json({ id: "cust-acc-3", displayName: "PendingFriendET" }));
      }
      if (url.includes("/friends/api/v1/bot-account-123/friends/cust-acc-3") && init?.method === "POST") {
        accepted = true;
        return Promise.resolve(new Response(null, { status: 204 }));
      }
      if (url.includes("/summary")) {
        return Promise.resolve(
          Response.json({
            friends: [],
            incoming: [{ accountId: "cust-acc-3", created: new Date().toISOString() }],
            outgoing: [],
          }),
        );
      }
      return Promise.resolve(Response.json({}));
    });
    vi.stubGlobal("fetch", fetchMock);

    const result = await checkCustomerFriendship("PendingFriendET");
    expect(accepted).toBe(true);
    expect(result.status).toBe("WAITING_PERIOD");
    expect(result.autoAccepted).toBe(true);
    expect(result.hoursRemaining).toBe(48);
  });

  it("returns NOT_FRIENDS when customer is not in bot friend list", async () => {
    const fetchMock = vi.fn().mockImplementation((url: string) => {
      if (url.includes("/oauth/token")) {
        return Promise.resolve(Response.json({ access_token: "tok", expires_in: 28800 }));
      }
      if (url.includes("/displayName/")) {
        return Promise.resolve(Response.json({ id: "cust-acc-4", displayName: "StrangerGamer" }));
      }
      if (url.includes("/summary")) {
        return Promise.resolve(Response.json({ friends: [], incoming: [], outgoing: [] }));
      }
      return Promise.resolve(Response.json({}));
    });
    vi.stubGlobal("fetch", fetchMock);

    const result = await checkCustomerFriendship("StrangerGamer");
    expect(result.status).toBe("NOT_FRIENDS");
    expect(result.botUsername).toBeDefined();
    expect(result.message).toContain("Not friends yet");
  });

  it("provides multi-bot details and truthfully warns that adding an unadded bot requires 48 hours and will not give instant delivery today", async () => {
    await setUpTwoBots(0, 5, "Today at 4:15 PM");

    const fiftyHoursAgo = new Date(Date.now() - 50 * 3600000).toISOString();

    const fetchMock = vi.fn().mockImplementation((url: string) => {
      const urlStr = String(url);
      if (urlStr.includes("/oauth/token")) {
        return Promise.resolve(Response.json({ access_token: "tok", expires_in: 28800 }));
      }
      if (urlStr.includes("/displayName/")) {
        return Promise.resolve(Response.json({ id: "cust-acc-truthful", displayName: "GamerTruthful" }));
      }
      if (urlStr.includes("bot-account-123/summary")) {
        // Customer is friends with Bot A for 50h
        return Promise.resolve(Response.json({
          friends: [{ accountId: "cust-acc-truthful", created: fiftyHoursAgo }],
          incoming: [],
          outgoing: [],
        }));
      }
      if (urlStr.includes("bot-b-id/summary")) {
        // Customer has NOT added Bot B
        return Promise.resolve(Response.json({
          friends: [],
          incoming: [],
          outgoing: [],
        }));
      }
      return Promise.resolve(Response.json({}));
    });
    vi.stubGlobal("fetch", fetchMock);

    const result = await checkCustomerFriendship("GamerTruthful");
    expect(result.status).toBe("ELIGIBLE");
    expect(result.bestBot?.botUsername).toBe("AbyQuest");
    expect(result.bestBot?.effectiveSlots).toBe(0);
    expect(result.bots?.length).toBe(2);

    // Friends with AbyQuest, but it has no capacity today: never a "Ready" lie.
    // The customer is told the quota is reached and when the next slot opens.
    expect(result.deliveryReady).toBe(false);
    expect(result.bestBot?.isFull).toBe(true);
    expect(result.bestBot?.nextResetFormatted).toBeTruthy();
    expect(result.message).toContain("daily gifting quota (5/5) is currently reached");
    expect(result.message).toContain("when the next slot recovers");
    expect(result.message).not.toMatch(/Ready/);
    expect(result.bots?.find((b) => b.botUsername === "AQ Support")?.status).toBe("NOT_FRIENDS");
  });

  it("checks every customer-visible bot live, in parallel, on each request", async () => {
    await setUpTwoBots(5, 5);
    const accepts: string[] = [];
    const calls = mockEpic(
      { "bot-account-123": { friends: [], incoming: [], outgoing: [] }, "bot-b-id": none },
      accepts,
    );
    const first = await checkCustomerFriendship("LiveGamer");
    expect(first.status).toBe("NOT_FRIENDS");
    expect(first.message).toContain("Not friends yet with our Epic accounts");
    const summariesAfterFirst = calls.filter((c) => c.includes("/summary")).length;
    expect(summariesAfterFirst).toBe(2);

    // The customer adds AbyQuest on Epic. The very next check sees it without
    // any admin sync, because nothing is cached between requests.
    mockEpic({
      "bot-account-123": { friends: [], incoming: [{ accountId: "cust-live", created: ago(0) }], outgoing: [] },
      "bot-b-id": none,
    }, accepts);
    const second = await checkCustomerFriendship("LiveGamer");
    expect(accepts).toEqual(["bot-account-123"]);
    expect(second.status).toBe("WAITING_PERIOD");
    expect(second.autoAccepted).toBe(true);
    expect(second.hoursRemaining).toBe(48);
    expect(second.message).toContain("Friend request detected and accepted");
    expect(second.live).toBe(true);
  });

  it("accepts the customer's request on every bot that has one, and reports each bot's status", async () => {
    await setUpTwoBots(5, 5);
    const accepts: string[] = [];
    mockEpic({
      "bot-account-123": { friends: [], incoming: [{ accountId: "cust-live", created: ago(1) }], outgoing: [] },
      "bot-b-id": { friends: [{ accountId: "cust-live", created: ago(20) }], incoming: [], outgoing: [] },
    }, accepts);
    const result = await checkCustomerFriendship("LiveGamer");
    expect(accepts).toEqual(["bot-account-123"]);
    const byName = Object.fromEntries((result.bots ?? []).map((b) => [b.botUsername, b]));
    expect(byName["AbyQuest"].status).toBe("WAITING_PERIOD");
    expect(byName["AbyQuest"].autoAccepted).toBe(true);
    expect(byName["AQ Support"].status).toBe("WAITING_PERIOD");
    expect(byName["AQ Support"].hoursRemaining).toBe(28);
    // The shortest wait leads.
    expect(result.bestBot?.botUsername).toBe("AQ Support");
  });

  it("records the accepted request on the bot's friend count and last check time", async () => {
    await setUpTwoBots(5, 5);
    mockEpic({
      "bot-account-123": {
        friends: [{ accountId: "someone-1", created: ago(90) }, { accountId: "someone-2", created: ago(30) }],
        incoming: [{ accountId: "cust-live", created: ago(0) }],
        outgoing: [],
      },
      "bot-b-id": none,
    });
    const before = Date.now();
    const result = await checkCustomerFriendship("LiveGamer");
    expect(result.bestBot?.autoAccepted).toBe(true);
    const state = await readOperationalState();
    const bot = state.sellerAccounts.find((a) => a.id === "test-sync-bot")!;
    expect(bot.friendsCount).toBe(3);
    expect(Date.parse(bot.lastCheckedAt ?? "")).toBeGreaterThanOrEqual(before - 1000);
    // The bot that had no request is untouched.
    const other = state.sellerAccounts.find((a) => a.id === "bot-account-b")!;
    expect(other.lastCheckedAt ?? null).not.toBe(bot.lastCheckedAt);
  });

  it("prefers a friend who can deliver now over one with no capacity left", async () => {
    await setUpTwoBots(0, 3);
    mockEpic({
      "bot-account-123": { friends: [{ accountId: "cust-live", created: ago(60) }], incoming: [], outgoing: [] },
      "bot-b-id": { friends: [{ accountId: "cust-live", created: ago(60) }], incoming: [], outgoing: [] },
    });
    const result = await checkCustomerFriendship("LiveGamer");
    expect(result.status).toBe("ELIGIBLE");
    expect(result.bestBot?.botUsername).toBe("AQ Support");
    expect(result.deliveryReady).toBe(true);
    expect(result.message).toContain("Ready for delivery once your payment is verified");
    expect(result.bestBot?.isFull).toBe(false);
    expect(result.bestBot?.nextResetFormatted).toBeNull();
  });

  it("never turns an Epic outage into a false 'not friends'", async () => {
    await setUpTwoBots(5, 5);
    mockEpic({ "bot-account-123": 503, "bot-b-id": 503 });
    const down = await checkCustomerFriendship("LiveGamer");
    expect(down.status).toBe("SERVICE_UNAVAILABLE");
    expect(down.bots?.every((b) => b.status === "SERVICE_UNAVAILABLE")).toBe(true);

    // One bot answers "no friendship", the other cannot be checked: unknown.
    mockEpic({ "bot-account-123": none, "bot-b-id": 503 });
    const mixed = await checkCustomerFriendship("LiveGamer");
    expect(mixed.status).toBe("SERVICE_UNAVAILABLE");

    // A confirmed friendship still counts even if the other bot is unreachable.
    mockEpic({
      "bot-account-123": { friends: [{ accountId: "cust-live", created: ago(72) }], incoming: [], outgoing: [] },
      "bot-b-id": 503,
    });
    const partial = await checkCustomerFriendship("LiveGamer");
    expect(partial.status).toBe("ELIGIBLE");
    expect(partial.bestBot?.botUsername).toBe("AbyQuest");
  });

  it("verifies an order against its assigned bot even when that bot is hidden", async () => {
    await setUpTwoBots(5, 5);
    await mutateState((s) => {
      const b = s.sellerAccounts.find((a) => a.id === "bot-account-b")!;
      b.isHidden = true;
    });
    mockEpic({
      "bot-account-123": { friends: [{ accountId: "cust-live", created: ago(80) }], incoming: [], outgoing: [] },
      "bot-b-id": none,
    });
    const normal = await checkCustomerFriendship("LiveGamer");
    expect((normal.bots ?? []).map((b) => b.botId)).toEqual(["test-sync-bot"]);

    const assigned = await checkCustomerFriendship("LiveGamer", { includeBotId: "bot-account-b" });
    const ids = (assigned.bots ?? []).map((b) => b.botId);
    expect(ids).toContain("bot-account-b");
    expect(assigned.bots?.find((b) => b.botId === "bot-account-b")?.status).toBe("NOT_FRIENDS");
  });

  it("the customer-facing result carries the bot's quota but no Epic account ids", async () => {
    await setUpTwoBots(0, 5);
    mockEpic({
      "bot-account-123": { friends: [{ accountId: "cust-live", created: ago(60) }], incoming: [], outgoing: [] },
      "bot-b-id": none,
    });
    const internal = await checkCustomerFriendship("LiveGamer");
    expect(internal.bestBot?.effectiveSlots).toBe(0);
    const publicJson = JSON.stringify(toPublicFriendshipCheck(internal));
    for (const leak of ["bot-account-123", "bot-b-id", "cust-live", "epicFriendsCount", "recommendation"])
      expect(publicJson).not.toContain(leak);
    const parsed = JSON.parse(publicJson);
    expect(parsed.bots).toHaveLength(2);
    expect(parsed.bestBot.deliveryReady).toBe(false);
    expect(parsed.bestBot).toMatchObject({ effectiveSlots: 0, maxSlots: 5, isFull: true });
    expect(parsed.bestBot.nextResetFormatted).toBeTruthy();
    expect(parsed.bestBot.nextRecoveryText).toMatch(/^Next slot recovers at \d\d:\d\d \(in /);
    const free = parsed.bots.find((b: { botId: string }) => b.botId === "bot-account-b");
    expect(free).toMatchObject({ isFull: false, nextResetFormatted: null });
  });

  it("the check-friendship route answers live, uncached and without internal data", async () => {
    await setUpTwoBots(0, 5);
    mockEpic({
      "bot-account-123": { friends: [], incoming: [{ accountId: "cust-live", created: ago(0) }], outgoing: [] },
      "bot-b-id": none,
    });
    const { POST } = await import("../src/app/api/epic/check-friendship/route");
    const ask = (name: string) =>
      POST(
        new Request("http://localhost:3000/api/epic/check-friendship", {
          method: "POST",
          headers: { origin: "http://localhost:3000", "content-type": "application/json" },
          body: JSON.stringify({ customerEpicUsername: name }),
        }),
      );
    const res = await ask("LiveGamer");
    expect(res.status).toBe(200);
    expect(res.headers.get("cache-control")).toContain("no-store");
    const text = await res.text();
    for (const leak of ["bot-account-123", "cust-live", "epicFriendsCount"])
      expect(text).not.toContain(leak);
    const body = JSON.parse(text);
    expect(body.status).toBe("WAITING_PERIOD");
    expect(body.autoAccepted).toBe(true);
    expect(body.live).toBe(true);
    expect(Date.parse(body.checkedAt)).toBeGreaterThan(Date.now() - 5000);

    // Epic changes between two requests: the second answer reflects it at once.
    mockEpic({
      "bot-account-123": { friends: [{ accountId: "cust-live", created: ago(49) }], incoming: [], outgoing: [] },
      "bot-b-id": none,
    });
    const again = await (await ask("LiveGamer")).json();
    expect(again.status).toBe("ELIGIBLE");
    expect(again.deliveryReady).toBe(false);
  });
});

describe("Account 5/5 Gifting Quota & Ethiopian Reset Time Schedule", () => {
  it("computes 5 available slots when no gifts have been sent in 24h", () => {
    const s = {
      giftFulfillments: [],
      orders: [],
      settings: { timezone: "Africa/Addis_Ababa" },
    } as unknown as import("../src/lib/types").State;

    const quota = getAccountGiftingSlots(s, "seller-1");
    expect(quota.maxSlots).toBe(5);
    expect(quota.usedSlots).toBe(0);
    expect(quota.remainingSlots).toBe(5);
    expect(quota.isFull).toBe(false);
    expect(quota.slots).toHaveLength(5);
    expect(quota.slots.every((sl) => sl.isAvailable)).toBe(true);
  });

  it("calculates slot return timetable with today vs tomorrow in Ethiopian Time (UTC+3)", () => {
    // Reference date: 2026-09-26 14:00 UTC = 17:00 (5:00 PM) EAT
    const now = new Date("2026-09-26T14:00:00Z");

    // Gift 1 sent 20 hours ago (resets in 4 hours -> today at 21:00 EAT)
    const gift1Time = new Date(now.getTime() - 20 * 3600 * 1000).toISOString();
    // Gift 2 sent 2 hours ago (resets in 22 hours -> tomorrow at 15:00 EAT)
    const gift2Time = new Date(now.getTime() - 2 * 3600 * 1000).toISOString();

    const s = {
      giftFulfillments: [
        { id: "g1", orderId: "ord-1", sellerAccountId: "seller-1", giftedAt: gift1Time, fulfillmentType: "MANUAL" },
        { id: "g2", orderId: "ord-2", sellerAccountId: "seller-1", giftedAt: gift2Time, fulfillmentType: "MANUAL" },
      ],
      orders: [
        { id: "ord-1", orderNumber: "YL-1001", sellerAccountId: "seller-1", orderType: "FORTNITE_GIFT", status: "COMPLETED", createdAt: gift1Time },
        { id: "ord-2", orderNumber: "YL-1002", sellerAccountId: "seller-1", orderType: "FORTNITE_GIFT", status: "COMPLETED", createdAt: gift2Time },
      ],
      settings: { timezone: "Africa/Addis_Ababa" },
    } as unknown as import("../src/lib/types").State;

    const quota = getAccountGiftingSlots(s, "seller-1", now);
    expect(quota.usedSlots).toBe(2);
    expect(quota.remainingSlots).toBe(3);
    expect(quota.isFull).toBe(false);

    // Slot 1: oldest gift, resets in 4h (Today in EAT)
    expect(quota.slots[0].isAvailable).toBe(false);
    expect(quota.slots[0].orderNumber).toBe("YL-1001");
    expect(quota.slots[0].resetsAtFormatted).toContain("Today at");
    expect(quota.slots[0].resetsAtFormatted).toContain("EAT");
    expect(quota.slots[0].resetsAtFormatted).toContain("4h");

    // Slot 2: recent gift, resets in 22h (Tomorrow in EAT)
    expect(quota.slots[1].isAvailable).toBe(false);
    expect(quota.slots[1].orderNumber).toBe("YL-1002");
    expect(quota.slots[1].resetsAtFormatted).toContain("Tomorrow at");
    expect(quota.slots[1].resetsAtFormatted).toContain("EAT");
    expect(quota.slots[1].resetsAtFormatted).toContain("22h");

    // Slots 3, 4, 5 are available
    expect(quota.slots[2].isAvailable).toBe(true);
    expect(quota.slots[3].isAvailable).toBe(true);
    expect(quota.slots[4].isAvailable).toBe(true);
  });
});

describe("Epic Device Auth Exchange & Permission Recovery", () => {
  afterEach(() => {
    vi.unstubAllGlobals();
  });

  it("exchanges launcher code and hops via exchange_code when direct deviceAuth lacks permissions", async () => {
    const fetchMock = vi.fn().mockImplementation((url: string, init?: RequestInit) => {
      const urlStr = String(url);
      const authHeader = String(init?.headers && (init.headers as Record<string, string>)["Authorization"]);
      const body = String(init?.body || "");

      // 1. Initial exchange: Android client fails (code was from launcher), then launcher client succeeds
      if (urlStr.includes("/account/api/oauth/token") && authHeader.includes(EPIC_AUTH_CLIENTS.FORTNITE_ANDROID.basic) && body.includes("authorization_code")) {
        return Promise.resolve(new Response(JSON.stringify({ errorMessage: "Code not found" }), { status: 400 }));
      }
      if (urlStr.includes("/account/api/oauth/token") && authHeader.includes(EPIC_AUTH_CLIENTS.LAUNCHER.basic) && body.includes("authorization_code")) {
        return Promise.resolve(Response.json({
          access_token: "launcher-access-token",
          account_id: "epic-account-999",
          displayName: "LauncherBotUser",
        }));
      }

      // 2. Direct deviceAuth attempt with launcher token -> fails with permissions error
      if (urlStr.includes("/deviceAuth") && authHeader.includes("Bearer launcher-access-token")) {
        return Promise.resolve(new Response(JSON.stringify({
          errorMessage: "Sorry your login does not posses the permissions 'account:public:account:deviceAuths CREATE' needed to perform the requested operation",
        }), { status: 403 }));
      }

      // 3. Request exchange_code using launcher token -> succeeds
      if (urlStr.includes("/account/api/oauth/exchange") && authHeader.includes("Bearer launcher-access-token")) {
        return Promise.resolve(Response.json({
          code: "intermediate-exchange-code-123",
          expiresInSeconds: 300,
        }));
      }

      // 4. Exchange intermediate exchange_code with Android client -> succeeds
      if (urlStr.includes("/account/api/oauth/token") && authHeader.includes(EPIC_AUTH_CLIENTS.FORTNITE_ANDROID.basic) && body.includes("intermediate-exchange-code-123")) {
        return Promise.resolve(Response.json({
          access_token: "android-access-token",
          account_id: "epic-account-999",
          displayName: "LauncherBotUser",
        }));
      }

      // 5. Retry deviceAuth with Android token -> succeeds!
      if (urlStr.includes("/deviceAuth") && authHeader.includes("Bearer android-access-token")) {
        return Promise.resolve(Response.json({
          accountId: "epic-account-999",
          deviceId: "brand-new-device-id-555",
          secret: "brand-new-secret-777",
        }));
      }

      return Promise.resolve(new Response("Not Found", { status: 404 }));
    });

    vi.stubGlobal("fetch", fetchMock);

    const result = await exchangeAuthCodeForDeviceAuth(
      "https://localhost/launcher/authorized?code=0123456789abcdef0123456789abcdef",
    );

    expect(result.accountId).toBe("epic-account-999");
    expect(result.displayName).toBe("LauncherBotUser");
    expect(result.deviceId).toBe("brand-new-device-id-555");
    expect(result.secret).toBe("brand-new-secret-777");
    expect(result.launcherAuth).toBe(EPIC_AUTH_CLIENTS.FORTNITE_ANDROID.basic);
  });

  it("creates deviceAuth directly when code is already from an authorized client", async () => {
    const fetchMock = vi.fn().mockImplementation((url: string, init?: RequestInit) => {
      const urlStr = String(url);
      const authHeader = String(init?.headers && (init.headers as Record<string, string>)["Authorization"]);

      if (urlStr.includes("/account/api/oauth/token")) {
        return Promise.resolve(Response.json({
          access_token: "android-direct-token",
          account_id: "epic-account-888",
          displayName: "DirectBotUser",
        }));
      }

      if (urlStr.includes("/deviceAuth") && authHeader.includes("Bearer android-direct-token")) {
        return Promise.resolve(Response.json({
          accountId: "epic-account-888",
          deviceId: "direct-device-id",
          secret: "direct-secret",
        }));
      }

      return Promise.resolve(new Response("Not Found", { status: 404 }));
    });

    vi.stubGlobal("fetch", fetchMock);

    const result = await exchangeAuthCodeForDeviceAuth("0123456789abcdef0123456789abcdef");
    expect(result.accountId).toBe("epic-account-888");
    expect(result.deviceId).toBe("direct-device-id");
    expect(result.secret).toBe("direct-secret");
  });

  it("throws a descriptive error when authorization code is invalid or expired", async () => {
    const fetchMock = vi.fn().mockResolvedValue(
      new Response(JSON.stringify({ errorMessage: "Sorry the authorization code you supplied was not found. It is possible that it was no longer valid" }), { status: 400 }),
    );
    vi.stubGlobal("fetch", fetchMock);

    await expect(
      exchangeAuthCodeForDeviceAuth("invalid-or-expired-code-12345"),
    ).rejects.toThrow("Epic Login failed");
  });
});

describe("Epic Account Metrics & Friend List Synchronization", () => {
  const origEnv = { ...process.env };

  beforeEach(() => {
    process.env.EPIC_BOT_ACCOUNT_ID = "bot-account-123";
    process.env.EPIC_BOT_DEVICE_ID = "bot-device-456";
    process.env.EPIC_BOT_SECRET = "bot-secret-789";
  });

  afterEach(() => {
    process.env = { ...origEnv };
    vi.unstubAllGlobals();
  });

  it("syncAccountAllMetrics queries V-Bucks, MCP gifting quota, and friend count", async () => {
    const { syncAccountAllMetrics } = await import("../src/server/epic/client");

    // Seed test seller account
    await mutateState((s) => {
      const existing = s.sellerAccounts.find((a) => a.id === "test-sync-bot");
      if (!existing) {
        s.sellerAccounts.push({
          id: "test-sync-bot",
          displayName: "AbyQuest",
          label: "AbyQuest",
          accountReference: "bot-account-123",
          epicAccountId: "bot-account-123",
          deviceId: "bot-device-456",
          secret: "bot-secret-789",
          region: "GLOBAL",
          notes: null,
          isEnabled: true,
          isActive: true,
          isPrimary: true,
          priority: 100,
          status: "ACTIVE",
          lastCheckedAt: null,
          acceptNewOrders: true,
          createdAt: new Date().toISOString(),
          updatedAt: new Date().toISOString(),
        });
      }
    });

    const fetchMock = vi.fn().mockImplementation((url: string) => {
      const urlStr = String(url);

      if (urlStr.includes("/account/api/oauth/token")) {
        return Promise.resolve(Response.json({
          access_token: "mock-valid-token",
          token_type: "bearer",
          expires_in: 28800,
          account_id: "bot-account-123",
        }));
      }

      if (urlStr.includes("/QueryProfile")) {
        return Promise.resolve(Response.json({
          profileRevision: 10,
          profileChanges: [
            {
              profile: {
                items: {
                  "Currency:MtxPurchased": { quantity: 2800 },
                  "Currency:MtxEarned": { quantity: 450 },
                },
                stats: {
                  attributes: {
                    gift_history: [],
                  },
                },
              },
            },
          ],
        }));
      }

      if (urlStr.includes("/summary")) {
        return Promise.resolve(Response.json({
          friends: [
            { accountId: "friend-1", created: new Date().toISOString() },
            { accountId: "friend-2", created: new Date().toISOString() },
          ],
          incoming: [],
          outgoing: [],
        }));
      }

      return Promise.resolve(new Response("Not Found", { status: 404 }));
    });

    vi.stubGlobal("fetch", fetchMock);

    const result = await syncAccountAllMetrics("test-sync-bot");
    expect(result.ok).toBe(true);
    expect(result.vbucks).toBe(3250);
    expect(result.availableSlots).toBe(5);
    expect(result.usedSlots).toBe(0);
    expect(result.friendsCount).toBe(2);
    expect(result.displayName).toBe("AbyQuest");
    expect(result.message).toContain("3,250 V-Bucks");
    expect(result.message).toContain("5 slots ready");
  });

  it("syncAccountFriendList auto-accepts incoming requests and updates seller state", async () => {
    const { syncAccountFriendList } = await import("../src/server/epic/friends-service");

    const fetchMock = vi.fn().mockImplementation((url: string, init?: RequestInit) => {
      const urlStr = String(url);

      if (urlStr.includes("/account/api/oauth/token")) {
        return Promise.resolve(Response.json({
          access_token: "mock-valid-token",
          expires_in: 28800,
          account_id: "bot-account-123",
        }));
      }

      if (urlStr.includes("/summary")) {
        return Promise.resolve(Response.json({
          friends: [{ accountId: "friend-1" }],
          incoming: [{ accountId: "incoming-cust-99" }],
          outgoing: [],
        }));
      }

      // Auto-accept call
      if (urlStr.includes("/friends/incoming-cust-99") && init?.method === "POST") {
        return Promise.resolve(new Response(null, { status: 204 }));
      }

      return Promise.resolve(new Response("Not Found", { status: 404 }));
    });

    vi.stubGlobal("fetch", fetchMock);

    const result = await syncAccountFriendList("test-sync-bot");
    expect(result.friendsCount).toBe(2); // 1 existing + 1 accepted
    expect(result.acceptedCount).toBe(1);
    expect(result.syncedAt).toBeDefined();
  });
});

describe("Epic bot credentials at rest", () => {
  const saved = { ...process.env };
  beforeEach(() => {
    delete process.env.EPIC_BOT_ACCOUNT_ID;
    delete process.env.EPIC_BOT_DEVICE_ID;
    delete process.env.EPIC_BOT_SECRET;
  });
  afterEach(() => {
    process.env = { ...saved };
    vi.unstubAllGlobals();
  });
  const account = (over: Record<string, unknown>) => ({
    isPrimary: true,
    isEnabled: true,
    isActive: true,
    epicAccountId: "enc-bot-id",
    accountReference: "enc-bot-id",
    displayName: "Enc Bot",
    ...over,
  });

  it("decrypts sealed credentials only when the auth client needs them", () => {
    const deviceId = encryptCredential("sealed-device", "deviceId"),
      secret = encryptCredential("sealed-secret", "secret");
    expect(isEncryptedCredential(deviceId)).toBe(true);
    expect(deviceId).not.toContain("sealed-device");
    const creds = getEpicBotCredentials({
      sellerAccounts: [account({ deviceId, secret })],
    });
    expect(creds.isConfigured).toBe(true);
    expect(creds.deviceId).toBe("sealed-device");
    expect(creds.secret).toBe("sealed-secret");
  });

  it("still reads legacy plaintext rows that have not been backfilled yet", () => {
    const creds = getEpicBotCredentials({
      sellerAccounts: [account({ deviceId: "legacy-device", secret: "legacy-secret" })],
    });
    expect(creds.deviceId).toBe("legacy-device");
    expect(creds.secret).toBe("legacy-secret");
  });

  it("skips an account whose ciphertext cannot be opened and uses the next one", () => {
    const good = account({
      isPrimary: false,
      epicAccountId: "good-id",
      accountReference: "good-id",
      deviceId: encryptCredential("good-device", "deviceId"),
      secret: encryptCredential("good-secret", "secret"),
    });
    const bad = account({
      deviceId: "enc:v1:AAAA:AAAA:AAAA",
      secret: "enc:v1:AAAA:AAAA:AAAA",
    });
    const creds = getEpicBotCredentials({ sellerAccounts: [bad, good] });
    expect(creds.deviceId).toBe("good-device");
  });

  it("revokes a device auth on Epic with a DELETE and never throws", async () => {
    const fetchMock = vi.fn().mockResolvedValue(new Response(null, { status: 204 }));
    vi.stubGlobal("fetch", fetchMock);
    await expect(revokeEpicDeviceAuth("acc 1", "dev1", "tok")).resolves.toBe(true);
    const [url, init] = fetchMock.mock.calls[0];
    expect(String(url)).toContain("/account/api/public/account/acc%201/deviceAuth/dev1");
    expect(init.method).toBe("DELETE");
    expect(init.headers.Authorization).toBe("Bearer tok");
    fetchMock.mockResolvedValue(new Response("gone", { status: 404 }));
    await expect(revokeEpicDeviceAuth("a", "d", "t")).resolves.toBe(true);
    fetchMock.mockResolvedValue(new Response("boom", { status: 500 }));
    await expect(revokeEpicDeviceAuth("a", "d", "t")).resolves.toBe(false);
    fetchMock.mockRejectedValue(new Error("network"));
    await expect(revokeEpicDeviceAuth("a", "d", "t")).resolves.toBe(false);
    await expect(revokeEpicDeviceAuth("", "d", "t")).resolves.toBe(false);
  });
});
