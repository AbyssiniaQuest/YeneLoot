import { test, expect } from "@playwright/test";
import { readFileSync } from "node:fs";
import path from "node:path";
import { createSeed } from "../../src/lib/seed";

test("provider controls hide games from search, navigation and homepage without deleting them", async ({ page }) => {
  await page.goto("/admin/login");
  const credentials = JSON.parse(readFileSync(path.join(process.env.E2E_DATA_DIR!, "dev-admin.json"), "utf8"));
  await page.getByLabel("Administrator email").fill(credentials.email);
  await page.getByLabel("Administrator password").fill(credentials.password);
  await page.getByRole("button", { name: "Sign in to admin" }).click();
  await expect(page).toHaveURL(/\/admin$/);
  const provider = createSeed().platforms[0];
  const headers = { Origin: "http://127.0.0.1:3100" };
  const before = await (await page.request.get("/api/catalog")).json();
  expect(before.total).toBeGreaterThan(0);
  const save = async (enabled: boolean) => {
    const response = await page.request.post("/api/admin/entities", { headers, data: { collection: "platforms", action: "save", value: { ...provider, groupName: "PC", adapter: "epic", priceTtlSeconds: 900, detailTtlSeconds: 86400, isEnabled: enabled } } });
    expect(response.status()).toBe(200);
  };
  try {
    await save(false);
    expect((await (await page.request.get("/api/catalog?q=Cyber")).json()).total).toBe(0);
    await page.goto("/");
    await expect(page.locator(".game-card")).toHaveCount(0);
    await expect(page.locator(".provider-menu").getByRole("link", { name: provider.name })).toHaveCount(0);
    await page.goto(`/games/${before.items[0].slug}`);
    await expect(page.getByRole("heading", { name: "This loot is out of reach." })).toBeVisible();
    await expect(page.locator(".detail-hero")).toHaveCount(0);
    expect((await page.request.post("/api/admin/sync", { headers, data: { type: "catalog", providerId: provider.id } })).status()).toBe(400);
  } finally { await save(true); }
  expect((await (await page.request.get("/api/catalog")).json()).total).toBe(before.total);
  await page.setViewportSize({ width: 360, height: 800 });
  await page.goto("/games");
  await page.locator(".brand-name").evaluateAll((elements) => elements.forEach((element) => { element.textContent = "YeneLoot Staging - Test Only"; }));
  expect(await page.evaluate(() => document.documentElement.scrollWidth <= innerWidth + 1)).toBe(true);
  expect(await page.evaluate(() => document.querySelector(".header-actions")!.getBoundingClientRect().bottom <= document.querySelector(".site-header")!.getBoundingClientRect().bottom)).toBe(true);
});
