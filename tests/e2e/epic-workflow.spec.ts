import { test, expect, type Page } from "@playwright/test";
import { readFileSync } from "node:fs";
import path from "node:path";
async function login(page: Page) {
  await page.goto("/admin/login");
  const c = JSON.parse(
    readFileSync(
      path.join(process.env.E2E_DATA_DIR!, "dev-admin.json"),
      "utf8",
    ),
  );
  await page.getByLabel("Administrator email").fill(c.email);
  await page.getByLabel("Administrator password").fill(c.password);
  await page.getByRole("button", { name: "Sign in to admin" }).click();
  await expect(page).toHaveURL(/\/admin$/);
}
test("editable purchase settings and identity platforms persist", async ({
  page,
}) => {
  await login(page);
  await page.goto("/admin/settings?section=Purchase%20notices");
  const title = page.getByLabel("Purchase Notice Title", { exact: true });
  await title.fill("Before You Order — QA");
  await page
    .getByRole("button", { name: "Save purchase notices", exact: true })
    .click();
  await expect(page.getByText("Settings saved", { exact: true })).toBeVisible();
  await page.goto("/checkout/GAME/game-1");
  await expect(
    page.getByRole("heading", { name: "Before You Order — QA", exact: true }),
  ).toBeVisible();
  await page.goto("/admin/settings?section=Purchase%20notices");
  await page
    .getByLabel("Purchase Notice Title", { exact: true })
    .fill("Before You Order");
  await page
    .getByRole("button", { name: "Save purchase notices", exact: true })
    .click();
  await expect(page.getByText("Settings saved", { exact: true })).toBeVisible();
  await page.goto("/admin/settings?section=Identity%20platforms");
  await page
    .getByRole("button", { name: "Add gaming identity platform", exact: true })
    .click();
  const dialog = page.getByRole("dialog");
  await dialog.getByLabel("Code", { exact: true }).fill("CUSTOM_QA");
  await dialog.getByLabel("Name", { exact: true }).fill("QA Console");
  await dialog.getByRole("button", { name: "Save changes" }).click();
  await expect(dialog).not.toBeVisible();
  await page.goto("/checkout/GAME/game-1");
  await expect(
    page
      .getByLabel("Add Another Platform")
      .locator("option", { hasText: "QA Console" }),
  ).toHaveCount(1);
});

test("Fortnite gifts do not require Ethiopian account confirmation while Epic games do", async ({
  page,
}) => {
  await page.goto("/checkout/FORTNITE_GIFT/v2%3A%2Fmock-shop-1");
  await expect(
    page.getByText("Fortnite Item Shop gifts can be received on accounts of any region"),
  ).toHaveCount(0);
  await expect(
    page.getByText("Epic gifting may require an established friendship."),
  ).toHaveCount(0);
  await page
    .getByLabel("Epic Games Display Name", { exact: true })
    .fill("FortnitePlayerQA");
  await page.getByRole("button", { name: "Review gaming account" }).click();
  await expect(
    page.getByText(/I confirm the Epic account is Ethiopian/i),
  ).toHaveCount(0);
  const checkboxes = page.getByRole("checkbox");
  await expect(checkboxes).toHaveCount(2);

  await page.goto("/checkout/GAME/game-1");
  await expect(
    page.getByText("This service is for Ethiopian Epic accounts"),
  ).toBeVisible();
  await page
    .getByLabel("Epic Games Display Name", { exact: true })
    .fill("GamePlayerQA");
  await page.getByRole("button", { name: "Review gaming account" }).click();
  await expect(
    page.getByText(/I confirm the Epic account is Ethiopian/i),
  ).toBeVisible();
});

