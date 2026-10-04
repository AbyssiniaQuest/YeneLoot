import { test, expect, type Page } from "@playwright/test";
import { readFileSync } from "node:fs";
test("saved friendships require reconfirmation and revocation clears open checks", async ({
  page,
}) => {
  await login(page);
  await page.setViewportSize({ width: 390, height: 844 });
  const headers = { Origin: "http://127.0.0.1:3100" };
  async function create() {
    const res = await page.request.post("/api/orders", {
      headers,
      data: {
        orderType: "FORTNITE_GIFT",
        productId: "v2:/mock-shop-1",
        epicUsername: "Returning.Mobile",
        telegramUsername: "returning_mobile",
        customerRegion: "ET",
        acceptedPolicy: true,
        identityConfirmed: true,
        giftConfirmed: true,
        idempotencyKey: crypto.randomUUID(),
      },
    });
    expect(res.status()).toBe(201);
    return (await res.json()).id as string;
  }
  async function act(
    orderId: string,
    action: string,
    extra: Record<string, unknown> = {},
  ) {
    const res = await page.request.post("/api/admin/orders", {
      headers,
      data: { orderId, action, ...extra },
    });
    expect(res.ok(), await res.text()).toBe(true);
  }
  const first = await create();
  await act(first, "assign-seller", { sellerAccountId: "seller-1" });
  await act(first, "record-friendship", {
    friendRequestSentAt: new Date(Date.now() - 49 * 3600000).toISOString(),
  });
  await act(first, "verify-friendship");
  const second = await create();
  await page.goto(`/admin/orders/${second}`);
  const confirm = page.getByRole("button", {
    name: "Reconfirm saved friendship",
  });
  await expect(confirm).toBeDisabled();
  await page.getByRole("checkbox", { name: /I checked in Epic/ }).check();
  await confirm.click();
  await expect(
    page
      .locator("p.notice")
      .filter({ hasText: "Friendship manually verified" }),
  ).toBeVisible();
  await page.goto("/admin/friendships?q=Returning.Mobile");
  await page.getByText("Revoke saved friendship", { exact: true }).click();
  await page
    .getByLabel("Reason", { exact: true })
    .fill("Recipient removed the seller");
  await page
    .getByRole("checkbox", {
      name: /I confirm this relationship is no longer valid/,
    })
    .check();
  await page
    .getByRole("button", { name: "Revoke friendship", exact: true })
    .click();
  await expect(
    page.locator(".status-badge").filter({ hasText: "REVOKED" }),
  ).toBeVisible();
  await page.goto(`/admin/orders/${second}`);
  await expect(
    page.getByRole("button", { name: "Reconfirm saved friendship" }),
  ).toHaveCount(0);
  await expect(
    page
      .locator("p.notice")
      .filter({ hasText: "Friendship manually verified" }),
  ).toHaveCount(0);
  await expect(
    page.getByRole("button", { name: "Process delivery", exact: true }),
  ).toBeDisabled();
});
async function login(page: Page) {
  await page.goto("/admin/login");
  const c = JSON.parse(
    readFileSync(process.env.E2E_DATA_DIR + "/dev-admin.json", "utf8"),
  );
  await page.getByLabel("Administrator email").fill(c.email);
  await page.getByLabel("Administrator password").fill(c.password);
  await page.getByRole("button", { name: "Sign in to admin" }).click();
  await expect(page).toHaveURL(/\/admin$/);
}
test("phone admin pages, navigation and editors fit the viewport", async ({
  page,
}) => {
  await page.setViewportSize({ width: 360, height: 800 });
  await login(page);
  await page.getByRole("button", { name: "More admin tools" }).click();
  await page
    .getByRole("dialog")
    .getByRole("link", { name: "Epic Accounts", exact: false })
    .click();
  await expect(page).toHaveURL(/\/admin\/epic-accounts$/);
  await page
    .getByRole("button", { name: "Add Epic Account", exact: true })
    .click();
  const dialog = page.getByRole("dialog");
  await expect(dialog).toBeVisible();
  const bounds = await dialog.boundingBox();
  expect(bounds!.x).toBeGreaterThanOrEqual(0);
  expect(bounds!.x + bounds!.width).toBeLessThanOrEqual(360);
  await dialog.getByRole("button", { name: "Close", exact: true }).click();
  for (const route of [
    "/admin",
    "/admin/orders",
    "/admin/catalog",
    "/admin/pricing",
    "/admin/fortnite",
    "/admin/friendships",
    "/admin/analytics",
    "/admin/content",
    "/admin/settings",
    "/admin/settings?section=Availability%20approvals",
    "/admin/settings?section=Payments",
    "/admin/settings?section=Communication",
    "/admin/staff",
    "/admin/audit",
  ]) {
    expect((await page.goto(route))!.status()).toBe(200);
    expect(
      await page.evaluate(
        () => document.documentElement.scrollWidth <= innerWidth + 1,
      ),
      route,
    ).toBe(true);
  }
  await page.goto("/admin/catalog?q=Cyberpunk");
  await page.locator(".responsive-admin-table").getByRole("button", { name: "Edit", exact: true }).click();
  await expect(
    page
      .getByRole("dialog")
      .getByRole("textbox", { name: "Description", exact: true }),
  ).toBeVisible();
  expect(
    await page.evaluate(
      () => document.documentElement.scrollWidth <= innerWidth + 1,
    ),
  ).toBe(true);
  await page.keyboard.press("Escape");
});
test("phone admin: bottom bar, menu badges, stage filters and short lists", async ({
  page,
}) => {
  await page.setViewportSize({ width: 390, height: 844 });
  await login(page);
  const bar = page.getByRole("navigation", { name: "Mobile admin navigation" });
  for (const name of ["Today", "Orders", "Chats", "More"])
    await expect(bar.getByText(name, { exact: true })).toBeVisible();
  await bar.getByRole("button", { name: "More admin tools" }).click();
  const menu = page.getByRole("dialog");
  await expect(menu.getByRole("link", { name: /Payments/ })).toBeVisible();
  await expect(menu.getByRole("link", { name: /Game Catalog/ })).toBeVisible();
  await expect(menu.getByRole("link", { name: /Friendships/ })).toHaveCount(0);
  await page.keyboard.press("Escape");

  await page.goto("/admin/orders");
  const stages = page.getByRole("navigation", { name: "Order stages" });
  for (const name of ["Check payment", "Ready to deliver", "Waiting", "Problems", "Done"])
    await expect(stages.getByText(name, { exact: false }).first()).toBeVisible();
  await expect(page.locator(".order-search-form select[name=filter] option")).toHaveCount(9);
  await page.goto("/admin/orders?stage=waiting");
  await expect(page.getByLabel("Friendship exceptions")).toBeVisible();

  await page.goto("/admin/orders");
  const first = page.locator("table a[href^='/admin/orders/']").first();
  if (await first.count()) {
    await first.click();
    await expect(page.getByLabel("Next action")).toBeVisible();
    await expect(page.getByLabel("Delivery essentials")).toBeVisible();
    expect(
      await page.evaluate(
        () => document.documentElement.scrollWidth <= innerWidth + 1,
      ),
    ).toBe(true);
  }

  for (const [route, max] of [
    ["/admin/catalog", 8000],
    ["/admin/fortnite", 8000],
  ] as const) {
    await page.goto(route);
    await page.waitForSelector("td[data-label]");
    const height = await page.evaluate(() => document.documentElement.scrollHeight);
    expect(height, route).toBeLessThan(max);
  }
  await page.goto("/admin/fortnite?q=zzzz-no-match");
  await expect(page.getByText("0 items")).toBeVisible();
});
