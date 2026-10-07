import { test, expect } from "@playwright/test";
import { readFileSync } from "node:fs";
import path from "node:path";
test("admin pages, price tester, and editorial changes persist", async ({
  page,
}) => {
  await page.goto("/admin/login");
  const creds = JSON.parse(
    readFileSync(
      path.join(process.env.E2E_DATA_DIR!, "dev-admin.json"),
      "utf8",
    ),
  );
  await page.getByLabel("Administrator email").fill(creds.email);
  await page.getByLabel("Administrator password").fill(creds.password);
  await page.getByRole("button", { name: "Sign in to admin" }).click();
  await expect(page).toHaveURL(/\/admin$/);
  const errors: string[] = [];
  page.on("pageerror", (e) => errors.push(e.message));
  for (const route of [
    "/admin/epic-accounts",
    "/admin/settings?section=Identity%20platforms",
    "/admin/settings?section=Product%20requirements",
    "/admin/settings?section=Purchase%20notices",
    "/admin/orders",
    "/admin/chats",
    "/admin/payments",
    "/admin/customers",
    "/admin/catalog",
    "/admin/pricing",
    "/admin/fortnite",
    "/admin/analytics",
    "/admin/content",
    "/admin/settings",
    "/admin/staff",
    "/admin/audit",
  ]) {
    expect((await page.goto(route))?.status()).toBe(200);
  }
  await page.goto("/admin/pricing");
  await page.getByRole("button", { name: "Calculate", exact: true }).click();
  await expect(page.locator(".price-breakdown")).toContainText("2,050 ETB");
  await expect(page.locator(".price-breakdown")).toContainText("Your profit");
  // The Epic games pricing card: nothing can be saved before its impact is shown.
  await expect(page.getByRole("heading", { name: "Epic games pricing" })).toBeVisible();
  await expect(page.getByLabel("Profit margin %")).toHaveValue("5");
  await expect(page.getByLabel("Minimum profit (ETB)")).toHaveValue("200");
  await expect(page.getByLabel("Customer cashback %")).toHaveValue("0");
  await expect(page.getByRole("button", { name: "Save Epic pricing" })).toBeDisabled();
  await page.getByLabel("Profit margin %").fill("0");
  await page.getByRole("button", { name: "Preview impact" }).click();
  await expect(page.getByText("Games that follow these rules")).toBeVisible();
  await expect(page.getByText("Average profit per game")).toBeVisible();
  await expect(page.getByRole("button", { name: "Save Epic pricing" })).toBeEnabled();
  await page.getByLabel("Profit margin %").fill("5");
  await expect(page.getByRole("button", { name: "Save Epic pricing" })).toBeDisabled();
  await page.goto("/admin/fortnite");
  await page.getByRole("button", { name: "Refresh shop", exact: true }).click();
  await expect(page.getByText("Shop refreshed", { exact: true })).toBeVisible();
  await page.goto("/admin/catalog?q=Cyberpunk");
  await page
    .locator(".responsive-admin-table")
    .getByRole("button", { name: "Edit", exact: true })
    .click();
  const dialog = page.getByRole("dialog");
  await dialog
    .getByRole("textbox", { name: "Description", exact: true })
    .fill(
      "QA editorial description: explore Night City and choose your story.",
    );
  await dialog
    .getByRole("group", { name: "Minimum requirements" })
    .getByRole("textbox", { name: "Memory", exact: true })
    .fill("16 GB QA");
  await dialog.getByRole("button", { name: "Save changes" }).click();
  await expect(dialog).not.toBeVisible();
  await page.goto("/games/cyberpunk-2077");
  await expect(
    page.getByText(
      "QA editorial description: explore Night City and choose your story.",
      { exact: true },
    ),
  ).toBeVisible();
  await expect(page.getByText("16 GB QA", { exact: true })).toBeVisible();
  expect(errors).toEqual([]);
});
test("public buttons, filters, and mobile layouts", async ({ page }) => {
  await page.goto("/");
  await expect(page.getByText("Loot for Less", { exact: true })).toBeVisible();
  await expect(page.getByText("Your next adventure starts here", { exact: false })).toHaveCount(0);
  await expect(page.locator(".hero-layout")).toBeVisible();
  await expect(page.locator(".fortnite-promo")).toBeVisible();
  await expect(page.locator(".proof-teaser")).toBeVisible();
  await expect(page.locator(".contact-banner")).toBeVisible();
  const initialHero = await page.locator(".hero-content h1").textContent();
  await page.waitForTimeout(5200);
  await expect(page.locator(".hero-content h1")).not.toHaveText(initialHero || "");
  await page.getByRole("button", { name: /Find your next game/ }).click();
  await page.getByRole("textbox", { name: "Search games" }).fill("assasin");
  await expect(
    page.getByRole("dialog").getByText("Assassin's Creed Mirage"),
  ).toBeVisible();
  await page.keyboard.press("Escape");
  await page.setViewportSize({ width: 390, height: 844 });
  await page.reload();
  const initialMobileHero = await page.locator(".hero-content h1").textContent();
  await page.waitForTimeout(5200);
  await expect(page.locator(".hero-content h1")).not.toHaveText(initialMobileHero || "");
  const errors: string[] = [];
  page.on("pageerror", (e) => errors.push(e.message));
  for (const route of [
    "/",
    "/games",
    "/games?genre=RPG",
    "/fortnite",
    "/proof",
    "/contact",
    "/legal/terms",
    "/legal/privacy",
    "/legal/refund",
    "/legal/gifting",
    "/legal/disclaimer",
  ]) {
    const response = await page.goto(route);
    expect(response?.status(), route).toBe(200);
  }
  await page.goto("/fortnite");
  await page.getByLabel("Search Fortnite shop").fill("kuno");
  await expect(
    page.getByRole("heading", { name: "Champion Kuno" }),
  ).toBeVisible();
  await expect(
    page.getByRole("heading", { name: "Renzo the Champion" }),
  ).not.toBeVisible();
  for (const width of [360, 390, 768, 1440]) {
    await page.setViewportSize({ width, height: 900 });
    for (const route of ["/", "/games", "/fortnite", "/checkout/GAME/game-1"]) {
      await page.goto(route);
      expect(
        await page.evaluate(
          () => document.documentElement.scrollWidth <= window.innerWidth + 1,
        ),
        `${route} at ${width}`,
      ).toBe(true);
    }
  }
  expect(errors).toEqual([]);
});
test("discovery and Item Shop open selectable V-Bucks packages without cart actions", async ({ page }) => {
  await page.setViewportSize({ width: 390, height: 844 });
  await page.goto("/");
  await page.getByRole("link", { name: /V-Bucks packages/i }).click();
  await expect(page).toHaveURL(/\/fortnite\/vbucks$/);
  await expect(page.getByRole("heading", { name: "V-Bucks packages" })).toBeVisible();
  expect(await page.evaluate(() => document.documentElement.scrollWidth <= window.innerWidth + 1)).toBe(true);
  await page.goto("/fortnite");
  await page.getByRole("link", { name: "V-Bucks packages", exact: true }).click();
  await expect(page).toHaveURL(/\/fortnite\/vbucks$/);
  await page.getByRole("link", { name: /1,000 V-Bucks/i }).click();
  await expect(page).toHaveURL(/\/fortnite\/vbucks\/package-1$/);
  await expect(page.getByRole("heading", { name: "1,000 V-Bucks" })).toBeVisible();
  await page.getByRole("link", { name: /V-Bucks packages/i }).click();
  await expect(page).toHaveURL(/\/fortnite\/vbucks$/);
  await page.getByRole("link", { name: /1,000 V-Bucks/i }).click();
  await expect(page.getByRole("button", { name: "Add 1,000 V-Bucks to cart" })).toHaveCount(0);
  await expect(page.getByRole("button", { name: "Buy now" })).toBeVisible();
});
test("customer discount prices are displayed and crossed out in birr", async ({ page }) => {
  await page.goto("/");
  const oldPrices = page.locator(".source-price");
  await expect(oldPrices.first()).toContainText("ETB");
  expect((await oldPrices.allTextContents()).every((price) => !price.includes("$"))).toBe(true);
  await page.goto("/games/cyberpunk-2077");
  await expect(page.locator(".purchase-panel .source-price")).toContainText("ETB");
  await expect(page.locator(".purchase-panel")).not.toContainText("$");
});
test("API rejects unauthorized access, CSRF, and tampered prices", async ({
  request,
}) => {
  const headers = { Origin: "http://127.0.0.1:3100" };
  expect(
    (
      await request.post("/api/admin/entities", {
        headers,
        data: { collection: "settings", action: "settings", value: {} },
      })
    ).status(),
  ).toBe(401);
  expect(
    (
      await request.post("/api/admin/orders", {
        headers,
        data: { orderId: "demo-order-0", action: "complete" },
      })
    ).status(),
  ).toBe(401);
  expect(
    (
      await request.post("/api/orders", {
        headers: { Origin: "https://untrusted.example" },
        data: {},
      })
    ).status(),
  ).toBe(403);
  const response = await request.post("/api/orders", {
    headers,
    data: {
      orderType: "GAME",
      productId: "game-1",
      epicUsername: "QAPlayer",
      telegramUsername: "testplayer",
      acceptedPolicy: true,
      idempotencyKey: crypto.randomUUID(),
      etbTotal: 1,
    },
  });
  expect(response.status()).toBe(400);
  const receipt = await request.get("/order/demo-order-0");
  expect(await receipt.text()).not.toContain("demo-player");
  expect(await receipt.text()).toContain("This loot is out of reach.");
});
test("admin edits the exchange rate: games reprice, V-Bucks and Item Shop prices do not", async ({
  page,
  request,
}) => {
  await page.goto("/admin/login");
  const creds = JSON.parse(
    readFileSync(
      path.join(process.env.E2E_DATA_DIR!, "dev-admin.json"),
      "utf8",
    ),
  );
  await page.getByLabel("Administrator email").fill(creds.email);
  await page.getByLabel("Administrator password").fill(creds.password);
  await page.getByRole("button", { name: "Sign in to admin" }).click();
  await expect(page).toHaveURL(/\/admin$/);

  const gamePrice = async () => {
    await page.goto("/games/cyberpunk-2077");
    return (await page.locator(".purchase-panel .detail-price strong").innerText()).trim();
  };
  const shopPrices = async () =>
    JSON.stringify(
      (await (await request.get("/api/fortnite/shop")).json()).items.map(
        (i: { id: string; etbPrice: number }) => [i.id, i.etbPrice],
      ),
    );
  const packagePrices = async () => {
    await page.goto("/fortnite/vbucks");
    return page.locator("main").innerText();
  };
  const setRate = async (value: string) => {
    await page.goto("/admin/pricing");
    const input = page.getByLabel("USD → ETB rate");
    await expect(input).toBeVisible();
    await expect(page.getByRole("button", { name: "Save rate" })).toBeDisabled();
    await input.fill(value);
    await page.getByRole("button", { name: "Save rate" }).click();
    // Nothing changes until the change is confirmed.
    await expect(page.getByText("Change the exchange rate?")).toBeVisible();
    await page.getByRole("button", { name: "Change rate" }).click();
    await expect(page.getByText(`Exchange rate is now ${value} ETB / USD`)).toBeVisible();
  };

  const before = {
    game: await gamePrice(),
    shop: await shopPrices(),
    packages: await packagePrices(),
  };
  try {
    await setRate("380");
    await expect(page.getByLabel("USD → ETB rate")).toHaveValue("380");
    const after = {
      game: await gamePrice(),
      shop: await shopPrices(),
      packages: await packagePrices(),
    };
    expect(after.game).not.toBe(before.game);
    expect(after.shop).toBe(before.shop);
    expect(after.packages).toBe(before.packages);
  } finally {
    await setRate("190");
  }
  expect(await gamePrice()).toBe(before.game);
});
