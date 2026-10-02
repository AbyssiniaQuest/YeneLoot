import { test, expect } from "@playwright/test";
import { readFileSync } from "node:fs";
import path from "node:path";

test("manual and HTTP payment methods show and validate only their provider fields", async ({ page }) => {
  await page.goto("/admin/login");
  const creds = JSON.parse(
    readFileSync(path.join(process.env.E2E_DATA_DIR!, "dev-admin.json"), "utf8"),
  );
  await page.getByLabel("Administrator email").fill(creds.email);
  await page.getByLabel("Administrator password").fill(creds.password);
  await page.getByRole("button", { name: "Sign in to admin" }).click();
  await expect(page).toHaveURL(/\/admin$/);
  await page.goto("/admin/settings?section=Payments");

  await page.getByRole("button", { name: "Add payment methods" }).click();
  const dialog = page.getByRole("dialog");
  const provider = dialog.getByLabel("Verification Provider");
  const namespace = dialog.getByLabel("Reference Namespace");
  const receiver = dialog.getByLabel("Verification Receiver Identifier");
  await expect(provider).toHaveValue("MANUAL");
  await expect(namespace).toHaveCount(0);
  await expect(receiver).toHaveCount(0);
  await dialog.getByLabel("Name", { exact: true }).fill("QA Manual Telebirr");
  await dialog.getByLabel("Account Name").fill("QA Account");
  await dialog.getByLabel("Account Identifier").fill("0912345678");
  await dialog.getByLabel("Instructions").fill("Use the transaction reference.");
  await dialog.getByLabel("Icon").fill("smartphone");
  await provider.selectOption("HTTP");
  await expect(namespace).toBeVisible();
  await expect(receiver).toBeVisible();
  await namespace.fill("QA_HTTP");
  await receiver.fill("0912345678");
  await provider.selectOption("MANUAL");
  await expect(namespace).toHaveCount(0);
  await expect(receiver).toHaveCount(0);
  await provider.selectOption("HTTP");
  await expect(namespace).toHaveValue("QA_HTTP");
  await expect(receiver).toHaveValue("0912345678");
  await provider.selectOption("MANUAL");
  await dialog.getByRole("button", { name: "Save changes" }).click();
  await expect(dialog).not.toBeVisible();
  await expect(page.getByText("QA Manual Telebirr", { exact: true })).toBeVisible();

  const manualRow = page.locator(".record-row").filter({ hasText: "QA Manual Telebirr" });
  await manualRow.getByRole("button", { name: "Edit" }).click();
  await expect(dialog.getByLabel("Verification Provider")).toHaveValue("MANUAL");
  await expect(dialog.getByLabel("Reference Namespace")).toHaveCount(0);
  await dialog.getByLabel("Instructions").fill("Updated manual instructions.");
  await dialog.getByRole("button", { name: "Save changes" }).click();
  await expect(dialog).not.toBeVisible();
  await expect(manualRow).toContainText("Updated manual instructions.");

  await page.getByRole("button", { name: "Add payment methods" }).click();
  await provider.selectOption("HTTP");
  await dialog.getByLabel("Name", { exact: true }).fill("QA HTTP Payment");
  await dialog.getByLabel("Account Name").fill("QA HTTP Account");
  await dialog.getByLabel("Account Identifier").fill("HTTP-ACCOUNT");
  await namespace.fill("QA_AUTO");
  await receiver.fill("HTTP-RECEIVER");
  await dialog.getByRole("button", { name: "Save changes" }).click();
  await expect(dialog).not.toBeVisible();
  const httpRow = page.locator(".record-row").filter({ hasText: "QA HTTP Payment" });
  await expect(httpRow).toBeVisible();
  await httpRow.getByRole("button", { name: "Edit" }).click();
  await expect(provider).toHaveValue("HTTP");
  await expect(namespace).toHaveValue("QA_AUTO");
  await expect(receiver).toHaveValue("HTTP-RECEIVER");
  await page.keyboard.press("Escape");

  const existingRow = page.locator(".record-row").filter({
    has: page.locator("strong").getByText("Telebirr", { exact: true }),
  });
  await existingRow.getByRole("button", { name: "Edit" }).click();
  await expect(dialog.getByLabel("Verification Provider")).toHaveValue("MANUAL");
  await expect(dialog.getByLabel("Reference Namespace")).toHaveCount(0);
  await dialog.getByLabel("Instructions").fill("Existing Telebirr edited.");
  await dialog.getByRole("button", { name: "Save changes" }).click();
  await expect(existingRow).toContainText("Existing Telebirr edited.");

  await page.getByRole("button", { name: "Add payment methods" }).click();
  await dialog.getByLabel("Name", { exact: true }).fill("QA Verify.ET Telebirr");
  await dialog.getByLabel("Account Name").fill("QA Receiver");
  await dialog.getByLabel("Account Identifier").fill("0912345678");
  await provider.selectOption("VERIFY_ET");
  await expect(receiver).toHaveValue("0912345678");
  await expect(dialog.getByLabel("Verification Bank")).toHaveValue("telebirr");
  await namespace.fill("TELEBIRR");
  await dialog.getByLabel("Instructions").fill("Transfer after the payment session starts.");
  await dialog.getByRole("button", { name: "Save changes" }).click();
  await expect(dialog).not.toBeVisible();
  await expect(page.getByText("QA Verify.ET Telebirr", { exact: true })).toBeVisible();
});
