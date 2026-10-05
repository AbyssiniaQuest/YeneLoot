import { test, expect, type Page, type Route } from "@playwright/test";

const CHECKOUT = "/checkout/FORTNITE_GIFT/v2%3A%2Fmock-shop-1";
const API = "**/api/epic/check-friendship";

type Body = Record<string, unknown>;
const bot = (name: string, status: string, extra: Body = {}) => ({
  botId: name.toLowerCase().replace(/\W+/g, "-"),
  botUsername: name,
  status,
  ...extra,
});
// A friend of 48h+ whose gifting quota for today is used up.
const full = {
  deliveryReady: false,
  effectiveSlots: 0,
  maxSlots: 5,
  isFull: true,
  nextResetFormatted: "Tomorrow at 2:30 PM EAT",
  nextSlotOpensIn: "5h 20m",
};
const reply = (route: Route, body: Body, delayMs = 0) =>
  new Promise<void>((resolve) =>
    setTimeout(
      () =>
        resolve(
          route.fulfill({
            status: 200,
            contentType: "application/json",
            headers: { "cache-control": "private, no-store" },
            body: JSON.stringify({
              customerEpicUsername: "QA Player",
              checkedAt: new Date().toISOString(),
              live: true,
              ...body,
            }),
          }),
        ),
      delayMs,
    ),
  );
const typeName = (page: Page, name: string) =>
  page.getByLabel("Epic Games Display Name", { exact: true }).fill(name);
const status = (page: Page) => page.getByTestId("epic-friendship-status");
const noSlotTalk = async (page: Page) => {
  const text = await page.locator("main").innerText();
  expect(text).not.toMatch(/\bslots?\b/i);
  expect(text).not.toMatch(/\d\s*\/\s*5/);
};

test("typing an Epic name runs a live lookup and shows the green banner with a clean bot list", async ({
  page,
}) => {
  await page.route(API, (route) =>
    reply(route, {
      status: "ELIGIBLE",
      botUsername: "AbyQuest",
      deliveryReady: true,
      elapsedHours: 60,
      bestBot: bot("AbyQuest", "ELIGIBLE", { deliveryReady: true }),
      bots: [
        bot("AbyQuest", "ELIGIBLE", { deliveryReady: true }),
        bot("AQ Support", "NOT_FRIENDS"),
      ],
    }),
  );
  await page.goto(CHECKOUT);
  const lookup = page.waitForRequest(
    (r) =>
      r.url().includes("/api/epic/check-friendship") &&
      r.method() === "POST" &&
      r.postDataJSON().customerEpicUsername === "QA Player",
  );
  await typeName(page, "QA Player");
  await lookup;
  await expect(status(page)).toHaveAttribute("data-status", "ELIGIBLE");
  await expect(status(page)).toContainText(
    "You are friends with AbyQuest! Ready for delivery.",
  );
  const rows = page.locator(".epic-bot-breakdown-item");
  await expect(rows).toHaveCount(2);
  await expect(rows.nth(0)).toContainText("AbyQuest");
  await expect(rows.nth(0)).toContainText("Ready");
  await expect(rows.nth(1)).toContainText("AQ Support");
  await expect(rows.nth(1)).toContainText("Not added");
  await noSlotTalk(page);
});

test("step 1 cards show only the bot name and a Copy button", async ({
  page,
}) => {
  await page.route(API, (route) =>
    reply(route, {
      status: "NOT_FRIENDS",
      botUsername: "AbyQuest",
      bots: [bot("AbyQuest", "NOT_FRIENDS"), bot("AQ Support", "NOT_FRIENDS")],
    }),
  );
  await page.goto(CHECKOUT);
  await typeName(page, "QA Player");
  await expect(status(page)).toHaveAttribute("data-status", "NOT_FRIENDS");
  const cards = page.locator(".epic-bot-card");
  await expect(cards.first()).toBeVisible();
  for (const card of await cards.all()) {
    const text = (await card.innerText()).replace(/\s+/g, " ").trim();
    const name = (await card.locator(".epic-bot-card-name").innerText()).trim();
    expect(text).toBe(`${name} Copy`);
    await expect(card.locator(".epic-bot-card-slots")).toHaveCount(0);
  }
  const copy = cards.first().getByRole("button", { name: /^Copy / });
  await copy.click();
  await expect(copy).toContainText("Copied! ✓");
  await expect(status(page)).toContainText(
    "Not friends yet. Please add our Epic account above on Epic Games / Fortnite to start.",
  );
  await noSlotTalk(page);
});

test("an incoming request is reported as accepted with the 48h cooldown started", async ({
  page,
}) => {
  await page.route(API, (route) =>
    reply(route, {
      status: "WAITING_PERIOD",
      botUsername: "AbyQuest",
      elapsedHours: 0,
      hoursRemaining: 48,
      autoAccepted: true,
      bestBot: bot("AbyQuest", "WAITING_PERIOD", {
        autoAccepted: true,
        hoursRemaining: 48,
        elapsedHours: 0,
      }),
      bots: [
        bot("AbyQuest", "WAITING_PERIOD", {
          autoAccepted: true,
          hoursRemaining: 48,
          elapsedHours: 0,
        }),
        bot("AQ Support", "WAITING_PERIOD", {
          hoursRemaining: 12,
          elapsedHours: 36,
        }),
      ],
    }),
  );
  await page.goto(CHECKOUT);
  await typeName(page, "QA Player");
  await expect(status(page)).toContainText(
    "Friend request detected and accepted! 48h cooldown started",
  );
  const rows = page.locator(".epic-bot-breakdown-item");
  await expect(rows.nth(0)).toContainText("48h wait");
  await expect(rows.nth(1)).toContainText("12h wait");
  await noSlotTalk(page);
});

test("a friend whose bot has no free slot today is never told 'ready' and sees when the next slot opens", async ({
  page,
}) => {
  await page.route(API, (route) =>
    reply(route, {
      status: "ELIGIBLE",
      botUsername: "AQ Support",
      deliveryReady: false,
      delivery: {
        verdict: "SCHEDULED",
        reason: "OK",
        deliverableAt: "2026-10-06T09:00:00.000Z",
        leavesAt: "2026-10-09T00:00:00.000Z",
        message:
          "Earliest delivery: Oct 6, 12:00 PM EAT. This item leaves the Item Shop on Oct 9, 3:00 AM EAT, so we can deliver in time.",
      },
      bestBot: bot("AQ Support", "ELIGIBLE", full),
      bots: [
        bot("AQ Support", "ELIGIBLE", full),
        bot("AbyQuest", "PENDING_REQUEST", { requestDirection: "OUTGOING" }),
      ],
    }),
  );
  await page.goto(CHECKOUT);
  await typeName(page, "QA Player");
  await expect(status(page)).toHaveAttribute("data-status", "ELIGIBLE");
  await expect(status(page)).toContainText(
    "You are friends with AQ Support, but its daily gifting quota (5/5) is currently reached.",
  );
  await expect(status(page)).toContainText(
    "Your order will be delivered Tomorrow at 2:30 PM EAT when the next slot recovers.",
  );
  await expect(page.locator("main")).not.toContainText("Ready for delivery");
  await expect(page.locator("main")).not.toContainText(
    "Ready for immediate delivery",
  );
  await expect(page.locator(".epic-bot-breakdown-item").nth(0)).toContainText(
    "Full (Slot opens in 5h 20m)",
  );
  await expect(page.locator(".epic-bot-breakdown-item").nth(0)).not.toContainText("Ready");
  await expect(page.locator(".epic-bot-breakdown-item").nth(1)).toContainText(
    "Pending",
  );
});

test("changing the name drops the old answer at once and looks the new name up live", async ({
  page,
}) => {
  let calls = 0;
  await page.route(API, (route) => {
    calls += 1;
    const first = route.request().postDataJSON().customerEpicUsername === "First Name";
    return reply(
      route,
      first
        ? { status: "ELIGIBLE", botUsername: "AbyQuest", deliveryReady: true }
        : { status: "NOT_FRIENDS", botUsername: "AbyQuest" },
      first ? 0 : 900,
    );
  });
  await page.goto(CHECKOUT);
  await typeName(page, "First Name");
  await expect(status(page)).toHaveAttribute("data-status", "ELIGIBLE");
  await typeName(page, "Second Name");
  // While the new lookup is in flight the old name's green banner is gone.
  await expect(status(page)).toHaveAttribute("data-status", "CHECKING");
  await expect(page.getByTestId("gift-delivery-notice")).toHaveCount(0);
  await expect(status(page)).toHaveAttribute("data-status", "NOT_FRIENDS");
  expect(calls).toBe(2);
});

test("an outage is reported as unavailable, never as 'not friends'", async ({
  page,
}) => {
  await page.route(API, (route) =>
    reply(route, {
      status: "SERVICE_UNAVAILABLE",
      botUsername: "AbyQuest",
      message: "We could not verify our Epic accounts right now.",
      bots: [bot("AbyQuest", "SERVICE_UNAVAILABLE"), bot("AQ Support", "SERVICE_UNAVAILABLE")],
    }),
  );
  await page.goto(CHECKOUT);
  await typeName(page, "QA Player");
  await expect(status(page)).toHaveAttribute("data-status", "SERVICE_UNAVAILABLE");
  await expect(page.getByText(/Not friends yet/)).toHaveCount(0);
  await expect(page.locator(".epic-bot-breakdown-item")).toHaveCount(0);
});

test("the status area fits a 360px phone without sideways scrolling", async ({
  page,
}) => {
  await page.setViewportSize({ width: 360, height: 740 });
  await page.route(API, (route) =>
    reply(route, {
      status: "WAITING_PERIOD",
      botUsername: "A Very Long Epic Bot Display Name 123",
      hoursRemaining: 30,
      elapsedHours: 18,
      bestBot: bot("A Very Long Epic Bot Display Name 123", "WAITING_PERIOD", {
        hoursRemaining: 30,
        elapsedHours: 18,
      }),
      bots: [
        bot("A Very Long Epic Bot Display Name 123", "WAITING_PERIOD", {
          hoursRemaining: 30,
          elapsedHours: 18,
        }),
        bot("AQ Support", "NOT_FRIENDS"),
      ],
    }),
  );
  await page.goto(CHECKOUT);
  await typeName(page, "QA Player");
  await expect(status(page)).toHaveAttribute("data-status", "WAITING_PERIOD");
  const overflow = await page.evaluate(
    () => document.documentElement.scrollWidth - document.documentElement.clientWidth,
  );
  expect(overflow).toBeLessThanOrEqual(0);
  const copy = page.locator(".epic-bot-copy-btn").first();
  const box = await copy.boundingBox();
  expect(box!.height).toBeGreaterThanOrEqual(44);
});

test("an item that can't reach this shopper in time is blocked before they pay", async ({
  page,
}) => {
  await page.route(API, (route) =>
    reply(route, {
      status: "WAITING_PERIOD",
      botUsername: "AbyQuest",
      elapsedHours: 10,
      hoursRemaining: 38,
      delivery: {
        verdict: "TOO_LATE",
        reason: "TIME",
        deliverableAt: "2026-10-06T09:00:00.000Z",
        leavesAt: "2026-10-05T00:00:00.000Z",
        message:
          "We can't deliver this item in time. It leaves the Item Shop on Oct 5, 3:00 AM EAT, and the earliest we could gift it to you is Oct 6, 12:00 PM EAT. Epic requires 48 hours of friendship before gifting.",
      },
      bestBot: bot("AbyQuest", "WAITING_PERIOD", { hoursRemaining: 38 }),
      bots: [bot("AbyQuest", "WAITING_PERIOD", { hoursRemaining: 38 })],
    }),
  );
  await page.goto(CHECKOUT);
  await typeName(page, "QA Player");
  const notice = page.getByTestId("gift-delivery-notice");
  await expect(notice).toHaveAttribute("data-verdict", "TOO_LATE");
  await expect(notice).toContainText("We can't deliver this item in time");
  await expect(
    page.getByRole("button", { name: /Review gaming account/ }),
  ).toBeDisabled();
});

test("an answer from saved records says so instead of posing as a live check", async ({
  page,
}) => {
  await page.route(API, (route) =>
    reply(route, {
      live: false,
      status: "WAITING_PERIOD",
      botUsername: "AbyQuest",
      elapsedHours: 20,
      hoursRemaining: 28,
      bestBot: bot("AbyQuest", "WAITING_PERIOD", { hoursRemaining: 28 }),
      bots: [bot("AbyQuest", "WAITING_PERIOD", { hoursRemaining: 28 })],
    }),
  );
  await page.goto(CHECKOUT);
  await typeName(page, "QA Player");
  await expect(page.getByTestId("epic-stale-note")).toContainText(
    "not a live check with Epic",
  );
});

test("a game checkout also runs the live Epic lookup and shows the friendship status", async ({
  page,
}) => {
  await page.route(API, (route) =>
    reply(route, {
      status: "NOT_FRIENDS",
      botUsername: "AbyQuest",
      bestBot: bot("AbyQuest", "NOT_FRIENDS"),
      bots: [bot("AbyQuest", "NOT_FRIENDS")],
    }),
  );
  await page.goto("/checkout/GAME/game-1");
  const lookup = page.waitForRequest(
    (r) =>
      r.url().includes("/api/epic/check-friendship") &&
      r.method() === "POST" &&
      r.postDataJSON().customerEpicUsername === "QA Player",
  );
  await typeName(page, "QA Player");
  await lookup;
  await expect(status(page)).toHaveAttribute("data-status", "NOT_FRIENDS");
  await expect(status(page)).toContainText("Not friends yet");
  await expect(page.locator(".epic-bot-intro-card")).toBeVisible();
  await expect(page.locator(".epic-bot-breakdown-item")).toHaveCount(0);
});
