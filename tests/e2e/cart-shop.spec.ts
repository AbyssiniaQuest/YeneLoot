import { test, expect } from "@playwright/test";

const KEY = "yeneloot-request-cart-v1";

test("an Item Shop item that left the shop is removed from the cart with a notice", async ({ page }) => {
  await page.goto("/fortnite");
  await page.getByRole("button", { name: /^Add .* to cart$/ }).first().click();
  await expect(page.getByText("Added to cart")).toBeVisible();
  // A line saved on an earlier day for an item that is no longer in today's shop.
  await page.evaluate((key) => {
    const lines = JSON.parse(localStorage.getItem(key) || "[]");
    lines.push({
      type: "FORTNITE_GIFT",
      productId: "left-the-shop-yesterday",
      title: "Yesterday's Emote",
      image: "",
      estimate: 500,
    });
    localStorage.setItem(key, JSON.stringify(lines));
  }, KEY);
  await page.goto("/cart");
  await expect(page.getByText("Yesterday's Emote left the Item Shop, so we removed it from your cart.")).toBeVisible();
  await expect(page.getByRole("heading", { name: "Yesterday's Emote" })).toHaveCount(0);
  // The item that is still in the shop stays, and there is no warning for it.
  await expect(page.locator(".cart-item")).toHaveCount(1);
  await expect(page.getByText("Currently unavailable")).toHaveCount(0);
  const saved = await page.evaluate((key) => JSON.parse(localStorage.getItem(key) || "[]"), KEY);
  expect(saved.map((l: { productId: string }) => l.productId)).not.toContain("left-the-shop-yesterday");
});
