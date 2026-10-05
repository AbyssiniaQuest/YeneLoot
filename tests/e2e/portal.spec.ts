import {
  test,
  expect,
  type Page,
  type APIRequestContext,
} from "@playwright/test";
import { readFileSync } from "node:fs";
import sharp from "sharp";
const headers = { Origin: "http://127.0.0.1:3100" };
async function post(
  request: APIRequestContext,
  url: string,
  data: unknown,
  status = 200,
) {
  const r = await request.post(url, { headers, data });
  expect(r.status(), await r.text()).toBe(status);
  return r.json();
}
// Default sign-up path: email + password. In demo mode no email is sent and
// the account is signed in straight away. The username is generated from the
// email prefix.
async function signup(page: Page) {
  const id = crypto.randomUUID().slice(0, 12).replaceAll("-", ""),
    username = `qa_${id}`,
    email = `${username}@example.test`,
    password = `QA-only-${crypto.randomUUID()}`;
  await page.goto("/account/login");
  await page.getByRole("tab", { name: "Create account", exact: true }).click();
  await page.getByLabel("Email", { exact: true }).fill(email);
  await page.getByLabel("Password", { exact: true }).fill(password);
  await page.getByRole("button", { name: "Create account & continue" }).click();
  await expect(page).toHaveURL(/\/account$/);
  return { username, email, password };
}
// Username-only sign-up: the explicit "no email" choice.
async function signupWithUsername(page: Page) {
  const username = `qa_${crypto.randomUUID().slice(0, 12).replaceAll("-", "")}`,
    password = `QA-only-${crypto.randomUUID()}`;
  await page.goto("/account/login");
  await page.getByRole("tab", { name: "Create account", exact: true }).click();
  await page
    .getByRole("button", { name: "No email? Use a username instead" })
    .click();
  await page.getByLabel("Username", { exact: true }).fill(username);
  await page.getByLabel("Password", { exact: true }).fill(password);
  await page.getByLabel(/I don't have an email/).check();
  await page.getByRole("button", { name: "Create account & continue" }).click();
  await expect(page).toHaveURL(/\/account$/);
  return { username, password };
}
async function adminLogin(page: Page) {
  await page.goto("/admin/login");
  const c = JSON.parse(
    readFileSync(process.env.E2E_DATA_DIR + "/dev-admin.json", "utf8"),
  );
  await page.getByLabel("Administrator email").fill(c.email);
  await page.getByLabel("Administrator password").fill(c.password);
  await page.getByRole("button", { name: "Sign in to admin" }).click();
  await expect(page).toHaveURL(/\/admin$/);
}
async function confirmCheckout(page: Page, epicName = "QA.Epic.Customer") {
  await page
    .getByLabel("Epic Games Display Name", { exact: true })
    .fill(epicName);
  // Fortnite gift checkouts intentionally hide the extra-platform picker.
  const platformPicker = page.getByLabel("Add Another Platform");
  if ((await platformPicker.count()) > 0) {
    await platformPicker.selectOption("identity-playstation");
    await page.getByLabel("PlayStation / PSN Username").fill("QA.PlayStation");
  }
  await expect(page.getByLabel("Telegram username")).toHaveCount(0);
  await page.getByRole("button", { name: "Review gaming account" }).click();
  for (const box of await page.getByRole("checkbox").all()) await box.check();
  await page.getByRole("button", { name: /^Buy/ }).click();
  await expect(page).toHaveURL(/\/account\/orders\/[^/]+\/payment$/);
  return page.url().split("/").at(-2)!;
}
test("V-Bucks Buy signs in and opens payment without gaming details", async ({ page }) => {
  await page.goto("/fortnite/vbucks/package-1");
  await expect(page.getByRole("button", { name: "Add 1,000 V-Bucks to cart" })).toHaveCount(0);
  await page.getByRole("button", { name: "Buy now" }).click();
  await expect(page).toHaveURL(/\/account\/login\?next=/);
  // Without a guest order or a returning-customer mark, Sign in is the default; a new customer opens the other tab.
  await expect(page.getByRole("tab", { name: "Sign in", selected: true })).toBeVisible();
  await page.getByRole("tab", { name: "Create account" }).click();
  await expect(page.getByRole("tab", { name: "Create account", selected: true })).toBeVisible();
  const email = `qa_${crypto.randomUUID().slice(0, 12).replaceAll("-", "")}@example.test`;
  await page.getByLabel("Email", { exact: true }).fill(email);
  await page.getByLabel("Password", { exact: true }).fill(`QA-only-${crypto.randomUUID()}`);
  await page.getByRole("button", { name: /^Create account & continue$/ }).click();
  await expect(page).toHaveURL(/\/account\/orders\/[^/]+\/payment$/, { timeout: 15000 });
  await expect(page.getByRole("heading", { name: "Complete your payment" })).toBeVisible();
  await expect(page.getByLabel("Transaction reference")).toBeVisible();
  await expect(page.getByLabel("Epic Games Display Name")).toHaveCount(0);
});
test("Verify.ET payment session locks the amount and rejects forged payment state", async ({ page, browser }) => {
  const adminContext = await browser.newContext();
  const admin = await adminContext.newPage();
  await adminLogin(admin);
  const stamp = new Date().toISOString();
  const methodId = crypto.randomUUID();
  await post(admin.request, "/api/admin/entities", {
    collection: "paymentMethods", action: "save", value: {
      id: methodId, createdAt: stamp, updatedAt: stamp,
      verificationProvider: "VERIFY_ET", verificationBank: "telebirr",
      referenceNamespace: "TELEBIRR", verificationReceiverIdentifier: "0912345678",
      name: "QA Verify.ET Telebirr", accountName: "QA Receiver", accountIdentifier: "0912345678",
      instructions: "Transfer only after this payment session starts.", icon: "smartphone", isEnabled: true, sortOrder: 99,
    },
  });
  await signup(page);
  await page.goto("/fortnite/vbucks/package-1");
  await page.getByRole("button", { name: "Buy now" }).click();
  await expect(page).toHaveURL(/\/account\/orders\/[^/]+\/payment$/);
  await page.getByLabel("Payment method").selectOption(methodId);
  await expect(page.getByText("QA Receiver")).toBeVisible();
  const endpoint = `/api/customer/orders/${page.url().split("/").at(-2)}/payment`;
  const payment = await (await page.request.get(endpoint)).json();
  expect(payment.paymentSession.methodId).toBe(methodId);
  expect(payment.paymentSession.receiverIdentifier).toBe("0912345678");
  expect(payment.paymentSession.amountEtb).toBe(payment.total);
  expect(Date.parse(payment.paymentSession.expiresAt) - Date.parse(payment.paymentSession.startedAt)).toBe(60 * 60000);
  expect((await (await page.request.get(`/api/conversations/${payment.conversationId}`)).json()).canWrite).toBe(false);
  const forged = await page.request.post(endpoint, { headers, data: {
    paymentMethodId: methodId, reference: "FAKE123", status: "AUTO_VERIFIED_AWAITING_ADMIN",
  } });
  expect(forged.status()).toBe(400);
  const forgedApproval = await page.request.post(endpoint, { headers, data: {
    action: "start", paymentMethodId: methodId, paymentStatus: "VERIFIED",
  } });
  expect(forgedApproval.status()).toBe(400);
  const otherContext = await browser.newContext();
  const other = await otherContext.newPage();
  await signup(other);
  expect((await other.request.get(endpoint)).status()).toBe(403);
  await otherContext.close();
  await adminContext.close();
});
test("customer signup, payment, private chat, admin delivery, completion and relogin history", async ({
  page,
  browser,
}) => {
  test.setTimeout(120000);
  const credentials = await signup(page);
  await page.goto("/games/cyberpunk-2077");
  await expect(
    page.getByRole("heading", { name: "About the game" }),
  ).toBeVisible();
  await expect(
    page.getByRole("heading", { name: "System requirements" }),
  ).toBeVisible();
  await page
    .getByRole("link", { name: "Buy now", exact: true })
    .first()
    .click();
  const id = await confirmCheckout(page);
  const paymentUrl = `/api/customer/orders/${id}/payment`;
  let payment = await (await page.request.get(paymentUrl)).json();
  const chatId = payment.conversationId;
  expect(
    (await (await page.request.get(`/api/conversations/${chatId}`)).json())
      .canWrite,
  ).toBe(true);
  await page
    .getByLabel("Transaction reference")
    .fill(`QA-${crypto.randomUUID()}`);
  await page.getByRole("button", { name: /Submit reference/ }).click();
  await expect(
    page.getByRole("status").filter({ hasText: /Manual review/i }).first(),
  ).toBeVisible();
  payment = await (await page.request.get(paymentUrl)).json();
  const adminContext = await browser.newContext(),
    admin = await adminContext.newPage();
  await adminLogin(admin);
  await admin.goto(`/admin/orders/${id}`);
  await expect(
    admin.getByText("QA.PlayStation", { exact: true }),
  ).toBeVisible();
  await expect(admin.getByRole("button", { name: "Approve payment", exact: true }))
    .toBeVisible({ timeout: 10000 })
    .catch(async (error) => {
      await test
        .info()
        .attach("admin-order", {
          body: await admin.locator("body").innerText(),
          contentType: "text/plain",
        });
      throw error;
    });
  await admin
    .getByLabel("Verification details or rejection reason")
    .fill("SAFE QA simulation: no real payment");
  await admin
    .getByRole("checkbox", { name: /I checked the transaction/ })
    .check();
  await admin.getByRole("button", { name: "Approve payment" }).click();
  await expect(
    admin.getByText("Payment review saved", { exact: true }),
  ).toBeVisible();
  expect(
    (await (await page.request.get(paymentUrl)).json()).verification.status,
  ).toBe("VERIFIED");
  await page.goto(`/account/chats/${chatId}`);
  await page
    .getByPlaceholder(
      "Say something…",
    )
    .fill("QA customer message");
  await page.getByRole("button", { name: "Send message", exact: true }).click();
  await expect(
    page.getByRole("log", { name: "Conversation messages" }).getByText("QA customer message", { exact: true }),
  ).toBeVisible();
  // Availability is confirmed automatically for a deliverable item; staff only
  // open the fold to renew or change it.
  await admin.getByText(/^Availability ·/).click();
  await expect(
    admin.getByRole("button", { name: "Renew approval", exact: true }),
  ).toBeVisible();
  await admin.goto(`/admin/chats/${chatId}`);
  await expect(
    admin.getByRole("log", { name: "Conversation messages" }).getByText("QA customer message", { exact: true }),
  ).toBeVisible();
  await admin
    .getByPlaceholder(
      "Say something…",
    )
    .fill("QA staff reply");
  await admin
    .getByRole("button", { name: "Send message", exact: true })
    .click();
  await expect(page.getByRole("log", { name: "Conversation messages" }).getByText("QA staff reply", { exact: true })).toBeVisible({
    timeout: 15000,
  });
  // Real image normalization and private storage route, using generated test pixels only.
  const image = await sharp({
    create: { width: 32, height: 32, channels: 3, background: "#34cfff" },
  })
    .png()
    .toBuffer();
  const upload = await admin.request.post(
    `/api/conversations/${chatId}/messages?staff=1`,
    {
      headers,
      multipart: {
        body: "QA delivery screenshot",
        clientMessageId: crypto.randomUUID(),
        image: { name: "qa.png", mimeType: "image/png", buffer: image },
      },
    },
  );
  expect(upload.status(), await upload.text()).toBe(201);
  await admin.reload();
  await admin.getByText("Send delivery", { exact: true }).click();
  await admin.getByLabel("Delivery title").fill("QA delivery");
  await admin
    .getByLabel("Customer instructions")
    .fill("Test only. This code cannot be redeemed.");
  await admin.getByLabel("Private code (optional)").fill("QA-NOT-REDEEMABLE");
  await admin
    .getByLabel("Delivery image (optional)")
    .selectOption({ index: 1 });
  await admin
    .getByRole("button", { name: "Send delivery to customer" })
    .click();
  await expect(
    page.getByRole("button", { name: "Reveal delivery code" }),
  ).toBeVisible({ timeout: 15000 });
  await page.getByRole("button", { name: "Reveal delivery code" }).click();
  await expect(
    page.getByText("QA-NOT-REDEEMABLE", { exact: true }),
  ).toBeVisible();
  await page.getByRole("button", { name: "I received this delivery" }).click();
  await admin.goto(`/admin/orders/${id}`);
  await admin
    .getByText("More actions, refunds and notes", { exact: true })
    .click();
  await admin
    .getByRole("combobox", { name: "Action", exact: true })
    .selectOption("complete");
  await admin
    .getByRole("checkbox", { name: /I have sent the delivery/ })
    .check();
  await admin.getByRole("button", { name: "Apply action" }).click();
  await expect(
    admin.getByText("This order is closed. Review its history below."),
  ).toBeVisible();
  await post(page.request, "/api/customer/auth", { action: "logout" });
  await page.goto("/account/login");
  await page.getByLabel("Email or username").fill(credentials.email);
  await page.getByLabel("Password", { exact: true }).fill(credentials.password);
  await page.getByRole("button", { name: "Sign in & continue" }).click();
  await expect(page).toHaveURL(/\/account$/);
  await page.goto("/account/orders");
  await expect(page.getByText("Cyberpunk 2077", { exact: true })).toBeVisible();
  await page.goto(`/account/chats/${chatId}`);
  await expect(
    page.getByRole("log", { name: "Conversation messages" }).getByText("QA customer message", { exact: true }),
  ).toBeVisible();
  const chat = await (
    await page.request.get(`/api/conversations/${chatId}`)
  ).json();
  expect(chat.order.status).toBe("COMPLETED");
  expect(chat.order.paymentStatus).toBe("VERIFIED");
  // Completed orders stay open for follow-up support messages (canWriteConversation).
  expect(chat.canWrite).toBe(true);
  expect(JSON.stringify(chat)).not.toContain("QA-NOT-REDEEMABLE");
  // Cross-customer isolation, including the actual stored image and encrypted code.
  const otherContext = await browser.newContext(),
    other = await otherContext.newPage();
  await signup(other);
  expect((await other.request.get(paymentUrl)).status()).toBe(403);
  expect(
    (await other.request.get(`/api/conversations/${chatId}`)).status(),
  ).toBe(403);
  const attachment = chat.messages.flatMap(
    (m: { attachments: { url: string }[] }) => m.attachments,
  )[0];
  expect((await page.request.get(attachment.url)).status()).toBe(200);
  expect((await other.request.get(attachment.url)).status()).toBe(403);
  await otherContext.close();
  await adminContext.close();
});

test("fake and reused references never unlock delivery; customer cannot elevate privileges", async ({
  page,
  browser,
}) => {
  await signup(page);
  const input = {
    orderType: "GAME",
    productId: "game-1",
    epicUsername: "QA.Fraud",
    telegramUsername: "",
    acceptedPolicy: true,
    identityConfirmed: true,
    giftConfirmed: true,
  };
  const order = await post(
    page.request,
    "/api/orders",
    { ...input, idempotencyKey: crypto.randomUUID() },
    201,
  );
  const payment = await post(
    page.request,
    `/api/customer/orders/${order.id}/payment`,
    {
      paymentMethodId: "payment-telebirr",
      reference: `FAKE-${crypto.randomUUID()}`,
    },
  );
  expect(payment.verification.status).toBe("MANUAL_REVIEW");
  const chatId = payment.conversationId;
  expect(
    (await (await page.request.get(`/api/conversations/${chatId}`)).json())
      .canWrite,
  ).toBe(true);
  for (const data of [
    {
      action: "review-payment",
      verificationId: payment.verification.id,
      approved: true,
      confirmed: true,
      note: "forged",
    },
    { action: "unlock", conversationId: chatId, note: "forged" },
    {
      action: "delivery",
      conversationId: chatId,
      title: "forged",
      instructions: "forged",
      deliveryType: "GAME_CODE",
      clientMessageId: crypto.randomUUID(),
    },
  ])
    await post(page.request, "/api/admin/portal", data, 401);
  await post(
    page.request,
    "/api/orders",
    { ...input, idempotencyKey: crypto.randomUUID(), etbTotal: 1 },
    400,
  );
  expect(
    (await page.request.delete(`/api/conversations/${chatId}`)).status(),
  ).toBe(405);
  const message = await page.request.post(
    `/api/conversations/${chatId}/messages`,
    {
      headers,
      multipart: { body: "bypass", clientMessageId: crypto.randomUUID() },
    },
  );
  expect(message.ok()).toBe(true);
  const adminContext = await browser.newContext(),
    admin = await adminContext.newPage();
  await adminLogin(admin);
  await admin.goto(`/admin/orders/${order.id}`);
  await admin
    .getByLabel("Verification details or rejection reason")
    .fill("QA reference not present in receiving account");
  await admin
    .getByRole("checkbox", { name: /I checked the transaction/ })
    .check();
  await admin.getByRole("button", { name: "Reject payment" }).click();
  await expect(
    admin.getByText("Payment review saved", { exact: true }),
  ).toBeVisible();
  expect(
    (
      await (
        await page.request.get(`/api/customer/orders/${order.id}/payment`)
      ).json()
    ).verification.status,
  ).toBe("REJECTED");
  const second = await post(
    page.request,
    "/api/orders",
    { ...input, idempotencyKey: crypto.randomUUID() },
    201,
  );
  const duplicate = await page.request.post(
    `/api/customer/orders/${second.id}/payment`,
    {
      headers,
      data: {
        paymentMethodId: "payment-telebirr",
        reference: payment.verification.reference,
      },
    },
  );
  const result = await duplicate.json();
  expect(
    !duplicate.ok() || result.verification.status === "DUPLICATE_REFERENCE",
  ).toBe(true);
  await post(
    admin.request,
    "/api/admin/orders",
    { orderId: order.id, action: "complete", confirmed: true },
    400,
  );
  await adminContext.close();
});

test("Fortnite gift and direct V-Bucks purchase use responsive account payment", async ({
  page,
}) => {
  await signup(page);
  await page.setViewportSize({ width: 390, height: 844 });
  await page.goto("/checkout/FORTNITE_GIFT/v2%3A%2Fmock-shop-1");
  await confirmCheckout(page);
  await page.goto("/checkout/VBUCKS_SERVICE/package-1");
  await expect(page).toHaveURL(/\/fortnite\/vbucks\/package-1$/);
  await page.getByRole("button", { name: "Buy now" }).click();
  await expect(page).toHaveURL(/\/account\/orders\/[^/]+\/payment$/);
  for (const route of ["/account/orders", "/account/chats"]) {
    await page.goto(route);
    expect(
      await page.evaluate(
        () => document.documentElement.scrollWidth <= innerWidth + 1,
      ),
      route,
    ).toBe(true);
  }
  for (const route of [
    "/account",
    "/account/orders",
    "/account/chats",
    "/account/profile",
    "/account/support",
  ]) {
    expect((await page.goto(route))?.status(), route).toBe(200);
    expect(
      await page.evaluate(
        () => document.documentElement.scrollWidth <= innerWidth + 1,
      ),
      route,
    ).toBe(true);
  }
});

test("mobile cart keeps separate checkout routes and removes one item at a time", async ({
  page,
}) => {
  await signup(page);
  await page.setViewportSize({ width: 390, height: 844 });
  await page.goto("/games/cyberpunk-2077");
  await page
    .getByRole("button", { name: "Add Cyberpunk 2077 to cart", exact: true })
    .click();
  await page.goto("/fortnite");
  await page
    .getByRole("button", { name: "Add Champion Kuno to cart", exact: true })
    .click();
  await page.goto("/cart");
  await expect(page.locator(".cart-item")).toHaveCount(2);
  await page.reload();
  await expect(page.locator(".cart-item")).toHaveCount(2);
  const game = page.locator(".cart-item").filter({ hasText: "Cyberpunk 2077" });
  const gift = page.locator(".cart-item").filter({ hasText: "Champion Kuno" });
  await expect(game.getByRole("link", { name: /Buy Cyberpunk 2077 now/ })).toHaveAttribute("href", /^\/checkout\/GAME\//);
  await expect(gift.getByRole("link", { name: /Buy Champion Kuno now/ })).toHaveAttribute("href", /^\/checkout\/FORTNITE_GIFT\//);
  await gift.getByRole("link", { name: /Buy Champion Kuno now/ }).click();
  await expect(page).toHaveURL(/\/checkout\/FORTNITE_GIFT\//);
  await confirmCheckout(page);
  await page.goto("/cart");
  await expect(gift).toHaveCount(0);
  await expect(page.locator(".cart-item")).toHaveCount(1);
  await game.getByRole("button", { name: "Remove Cyberpunk 2077 from cart" }).click();
  await expect(page.locator(".cart-item")).toHaveCount(0);
});

test("sign-in and create-account tabs keep typed values and the password can be shown", async ({
  page,
}) => {
  await page.goto("/account/login");
  // No checkout redirect: the visitor lands on Sign in.
  await expect(page.getByRole("tab", { name: "Sign in", selected: true })).toBeVisible();
  await page.getByLabel("Email or username").fill("someone@example.com");
  await page.getByLabel("Password", { exact: true }).fill("hunter-two");
  await page.getByRole("tab", { name: "Create account", exact: true }).click();
  await expect(page.getByLabel("Email", { exact: true })).toHaveValue("someone@example.com");
  const password = page.getByLabel("Password", { exact: true });
  await expect(password).toHaveValue("hunter-two");
  // The rule sits above the field and is linked to it.
  await expect(page.locator("#auth-password-hint")).toHaveText("Use at least 8 characters.");
  await expect(password).toHaveAttribute("aria-describedby", /auth-password-hint/);
  expect(
    await page.evaluate(() => {
      const hint = document.getElementById("auth-password-hint"),
        input = document.getElementById("auth-password");
      return !!hint && !!input && !!(hint.compareDocumentPosition(input) & Node.DOCUMENT_POSITION_FOLLOWING);
    }),
  ).toBe(true);
  // Show / hide toggle.
  await expect(password).toHaveAttribute("type", "password");
  await page.getByRole("button", { name: "Show password" }).click();
  await expect(password).toHaveAttribute("type", "text");
  await expect(password).toHaveValue("hunter-two");
  await page.getByRole("button", { name: "Hide password" }).click();
  await expect(password).toHaveAttribute("type", "password");
  // Username mode is a secondary link, and its value survives a tab round trip.
  await page.getByRole("button", { name: "No email? Use a username instead" }).click();
  await page.getByLabel("Username", { exact: true }).fill("tab_keeper");
  await page.getByRole("tab", { name: "Sign in" }).click();
  await expect(page.getByLabel("Email or username")).toHaveValue("someone@example.com");
  await page.getByRole("tab", { name: "Create account", exact: true }).click();
  await expect(page.getByLabel("Username", { exact: true })).toHaveValue("tab_keeper");
  await expect(page.getByLabel("Password", { exact: true })).toHaveValue("hunter-two");
  await expect(page.getByLabel(/I don't have an email/)).not.toBeChecked();
});

test("common and short passwords are refused with friendly inline messages", async ({
  page,
}) => {
  const id = crypto.randomUUID().slice(0, 10).replaceAll("-", "");
  await page.goto("/account/login");
  await page.getByRole("tab", { name: "Create account", exact: true }).click();
  await page.getByLabel("Email", { exact: true }).fill(`weak_${id}@example.test`);
  await page.getByLabel("Password", { exact: true }).fill("password");
  await page.getByRole("button", { name: "Create account & continue" }).click();
  await expect(page.getByText("Choose a less common password")).toBeVisible();
  await expect(page.getByLabel("Password", { exact: true })).toHaveAttribute("aria-invalid", "true");
  // Eight characters is enough when the password is not on the common list.
  await page.getByLabel("Password", { exact: true }).fill("k9#mQ2xv");
  await page.getByRole("button", { name: "Create account & continue" }).click();
  await expect(page).toHaveURL(/\/account$/);
  // The server also enforces it, whatever the browser sends.
  const weak = await page.request.post("/api/customer/auth", {
    headers,
    data: { action: "signup", email: `weak2_${id}@example.test`, password: "12345" },
  });
  expect(weak.status()).toBe(400);
  expect((await weak.json()).error).toMatch(/at least 8 characters/);
  const sevenChars = await page.request.post("/api/customer/auth", {
    headers,
    data: { action: "signup", email: `weak3_${id}@example.test`, password: "k9#mQ2x" },
  });
  expect(sevenChars.status()).toBe(400);
  expect((await sevenChars.json()).error).toMatch(/at least 8 characters/);
});

test("generated usernames are unique and the profile shows them", async ({ page, browser }) => {
  const prefix = `dup${crypto.randomUUID().slice(0, 8).replaceAll("-", "")}`;
  const sign = async (target: Page, domain: string) => {
    await target.goto("/account/login");
    await target.getByRole("tab", { name: "Create account", exact: true }).click();
    await target.getByLabel("Email", { exact: true }).fill(`${prefix}@${domain}`);
    await target.getByLabel("Password", { exact: true }).fill(`QA-only-${crypto.randomUUID()}`);
    await target.getByRole("button", { name: "Create account & continue" }).click();
    await expect(target).toHaveURL(/\/account$/);
    await target.goto("/account/profile");
    return target.getByLabel("YeneLoot username").inputValue();
  };
  expect(await sign(page, "example.test")).toBe(prefix);
  const other = await browser.newContext();
  const second = await sign(await other.newPage(), "example.org");
  expect(second).toMatch(new RegExp(`^${prefix}_\\d{2,}$`));
  await other.close();
});

test("username-only sign-up needs the explicit choice and keeps working", async ({ page }) => {
  const credentials = await signupWithUsername(page);
  await post(page.request, "/api/customer/auth", { action: "logout" });
  await page.goto("/account/login");
  await page.getByLabel("Email or username").fill(credentials.username);
  await page.getByLabel("Password", { exact: true }).fill(credentials.password);
  await page.getByRole("button", { name: "Sign in & continue" }).click();
  await expect(page).toHaveURL(/\/account$/);
  // The server refuses a username-only account without the explicit choice.
  const refused = await page.request.post("/api/customer/auth", {
    headers,
    data: { action: "signup", username: `qa_${crypto.randomUUID().slice(0, 10).replaceAll("-", "")}`, password: "k9#mQ2xv" },
  });
  expect(refused.status()).toBe(400);
});

test("Security page: add an email later, sign out of all devices, show new password", async ({
  page,
  browser,
}) => {
  const credentials = await signupWithUsername(page);
  await page.goto("/account/security");
  await expect(page.getByRole("heading", { name: "Add or verify email" })).toBeVisible();
  const newPassword = page.getByLabel("New password", { exact: true });
  await expect(newPassword).toHaveAttribute("type", "password");
  await page.getByRole("button", { name: "Show new password" }).click();
  await expect(newPassword).toHaveAttribute("type", "text");
  await expect(page.locator("#security-new-password-hint")).toHaveText("Use at least 8 characters.");
  // Add an email (demo mode saves it without sending mail).
  const email = `${credentials.username}@example.test`;
  await page.getByLabel("Email address").fill(email);
  await page.getByRole("button", { name: "Add email" }).click();
  await expect(page.getByRole("status").filter({ hasText: /Email saved/ })).toBeVisible();
  // Both the username and the new email now sign in.
  const second = await browser.newContext();
  const other = await second.newPage();
  await other.goto("/account/login");
  await other.getByLabel("Email or username").fill(email);
  await other.getByLabel("Password", { exact: true }).fill(credentials.password);
  await other.getByRole("button", { name: "Sign in & continue" }).click();
  await expect(other).toHaveURL(/\/account$/);
  // Sign out of all devices ends the other browser's session too.
  await page.reload();
  await page.getByRole("button", { name: "Sign out of all devices" }).click();
  await expect(page).toHaveURL(/\/account\/login/);
  await other.goto("/account/orders");
  await expect(other).toHaveURL(/\/account\/login/);
  await second.close();
});

test("logged-out header shows Sign in without overflowing a phone screen", async ({ page }) => {
  await page.setViewportSize({ width: 360, height: 800 });
  await page.goto("/");
  await expect(page.locator(".site-header").getByRole("link", { name: "Sign in" })).toBeVisible();
  expect(
    await page.evaluate(() => document.documentElement.scrollWidth <= innerWidth + 1),
  ).toBe(true);
});

test("a wrong password shows the sign-in message and is not counted as a lockout for good logins", async ({ page }) => {
  const credentials = await signup(page);
  await post(page.request, "/api/customer/auth", { action: "logout" });
  await page.goto("/account/login");
  await page.getByLabel("Email or username").fill(credentials.email);
  await page.getByLabel("Password", { exact: true }).fill("definitely-wrong");
  await page.getByRole("button", { name: "Sign in & continue" }).click();
  await expect(page.getByRole("alert").filter({ hasText: /incorrect/ })).toBeVisible();
  // Several good sign-ins in a row are never throttled.
  for (let i = 0; i < 4; i++) {
    await post(page.request, "/api/customer/auth", { action: "login", identifier: credentials.email, password: credentials.password });
    await post(page.request, "/api/customer/auth", { action: "logout" });
  }
});
test("the sign-in status check only answers for a signed-in browser and keeps destinations safe", async ({ page }) => {
  const before = await post(page.request, "/api/customer/auth", { action: "status", next: "/account/orders" });
  expect(before.next).toBeNull();
  await signup(page);
  const after = await post(page.request, "/api/customer/auth", { action: "status", next: "/account/orders" });
  expect(after.next).toBe("/account/orders");
  // Anything outside the allowed in-app destinations falls back to the account page.
  const unsafe = await post(page.request, "/api/customer/auth", { action: "status", next: "https://evil.example/steal" });
  expect(unsafe.next).toBe("/account");
});
test("a customer can correct a payment reference and send an optional screenshot to the admin chat", async ({ page, browser }) => {
  test.setTimeout(120000);
  await signup(page);
  await page.goto("/games/cyberpunk-2077");
  await page.getByRole("link", { name: "Buy now", exact: true }).first().click();
  const id = await confirmCheckout(page);
  const paymentUrl = `/api/customer/orders/${id}/payment`;
  const chatId = (await (await page.request.get(paymentUrl)).json()).conversationId;
  // The phone-dialer shortcut is gone from the payment page.
  await expect(page.getByRole("link", { name: /Dial \*127#/ })).toHaveCount(0);
  const wrong = `QA-${crypto.randomUUID()}`.toUpperCase();
  await page.getByLabel("Transaction reference").fill(wrong);
  await page.getByRole("button", { name: /Submit reference/ }).click();
  await expect(page.getByRole("heading", { name: /Waiting for Manual Review/ })).toBeVisible();
  await expect(page.getByText(wrong, { exact: true }).first()).toBeVisible();
  // Edit the reference.
  const right = `QA-${crypto.randomUUID()}`.toUpperCase();
  await page.getByRole("button", { name: "Edit reference" }).click();
  await page.getByLabel("Correct transaction reference").fill(right);
  await page.getByRole("button", { name: "Save reference" }).click();
  await expect(page.getByText(right, { exact: true }).first()).toBeVisible();
  await expect(page.getByText(wrong, { exact: true })).toHaveCount(0);
  const view = await (await page.request.get(paymentUrl)).json();
  expect(view.verification.reference).toBe(right);
  // Optional screenshot, sent into the order chat.
  const png = await sharp({
    create: { width: 48, height: 48, channels: 3, background: "#ffffff" },
  }).png().toBuffer();
  await page.getByLabel("Payment screenshot").setInputFiles({
    name: "receipt.png",
    mimeType: "image/png",
    buffer: png,
  });
  await page.getByRole("button", { name: "Send screenshot to our team" }).click();
  await expect(page.getByText("Screenshot sent to our team.")).toBeVisible();
  const chat = await (await page.request.get(`/api/conversations/${chatId}`)).json();
  const sent = chat.messages.find((m: { messageType: string }) => m.messageType === "IMAGE");
  expect(sent.body).toBe(`Payment screenshot for reference ${right}`);
  expect(sent.attachments).toHaveLength(1);
  // The admin sees it in the same chat.
  const adminContext = await browser.newContext(),
    admin = await adminContext.newPage();
  await adminLogin(admin);
  await admin.goto(`/admin/chats/${chatId}`);
  await expect(
    admin.getByRole("log", { name: "Conversation messages" }).getByText(`Payment screenshot for reference ${right}`),
  ).toBeVisible();
  // The receipt sits beside the approve / reject icons.
  await expect(admin.getByAltText("Receipt sent by the customer")).toBeVisible();
  // Staff are told about the screenshot and the corrected reference by name.
  const notes = await (await admin.request.get("/api/portal/notifications?staff=1")).json();
  const titles = notes.notifications.map((n: { title: string }) => n.title);
  expect(titles).toContain("Payment screenshot received");
  expect(titles).toContain("Customer corrected the payment reference");
  await adminContext.close();
});
test("staff approve a payment from the order chat with the icon, and the chat list leads with the username", async ({ page, browser }) => {
  test.setTimeout(120000);
  const { username } = await signup(page);
  await page.goto("/games/cyberpunk-2077");
  await page.getByRole("link", { name: "Buy now", exact: true }).first().click();
  // A name of its own: checkout allows only a few orders per Epic name every 10 minutes.
  const id = await confirmCheckout(page, `QA.Today.${Date.now().toString(36)}`);
  const paymentUrl = `/api/customer/orders/${id}/payment`;
  const chatId = (await (await page.request.get(paymentUrl)).json()).conversationId;
  await page.getByLabel("Transaction reference").fill(`QA-${crypto.randomUUID()}`.toUpperCase());
  await page.getByRole("button", { name: /Submit reference/ }).click();
  await expect(page.getByRole("heading", { name: /Waiting for Manual Review/ })).toBeVisible();
  const adminContext = await browser.newContext(),
    admin = await adminContext.newPage();
  await adminLogin(admin);
  await admin.goto(`/admin/chats/${chatId}`);
  // The chat list names the customer first; the order number stays beside it.
  const active = admin.locator(".telegram-sidebar-item.active");
  await expect(active.locator(".telegram-item-user strong")).toHaveText(username);
  await expect(active.locator(".telegram-item-user small")).toContainText("YL-");
  // Approve with the icon, after a confirmation.
  await admin.getByRole("button", { name: "Approve payment" }).click();
  await expect(admin.getByRole("group", { name: "Confirm payment decision" })).toBeVisible();
  await admin.getByRole("button", { name: "Confirm approve" }).click();
  await expect(admin.getByText("Payment approved", { exact: true })).toBeVisible();
  // The same record the Payments page uses is now verified, and the order follows.
  expect((await (await page.request.get(paymentUrl)).json()).verification.status).toBe("VERIFIED");
  await expect(admin.locator(".chat-order-facts .status-badge-green")).toHaveText(/Verified/i);
  await expect(admin.getByRole("button", { name: "Approve payment" })).toHaveCount(0);
  await adminContext.close();
});
test("the admin home lists today's work, payments are decided in Orders, and the chat has quick replies", async ({ page, browser }) => {
  test.setTimeout(150000);
  const { username } = await signup(page);
  await page.goto("/games/cyberpunk-2077");
  await page.getByRole("link", { name: "Buy now", exact: true }).first().click();
  const id = await confirmCheckout(page, `QA.Home.${Date.now().toString(36)}`);
  const paymentUrl = `/api/customer/orders/${id}/payment`;
  const chatId = (await (await page.request.get(paymentUrl)).json()).conversationId;
  await page.getByLabel("Transaction reference").fill(`QA-${crypto.randomUUID()}`.toUpperCase());
  await page.getByRole("button", { name: /Submit reference/ }).click();
  await expect(page.getByRole("heading", { name: /Waiting for Manual Review/ })).toBeVisible();
  const adminContext = await browser.newContext(),
    admin = await adminContext.newPage();
  await adminLogin(admin);
  // Today: one list, payments first, grouped under the customer's username.
  await admin.goto("/admin");
  const payments = admin.getByRole("region", { name: "Check payment" });
  await expect(payments).toBeVisible();
  await expect(payments.getByText(username, { exact: true })).toBeVisible();
  // Chat quick replies fill the message box for editing.
  await admin.goto(`/admin/chats/${chatId}`);
  await admin.getByRole("button", { name: "Add this Epic account as a friend" }).click();
  await expect(admin.locator("textarea.telegram-textarea")).toHaveValue(/friend request/);
  // The order page links to the chat instead of embedding a second copy.
  await admin.goto(`/admin/orders/${id}`);
  await expect(admin.getByText("Live Chat & Slips")).toHaveCount(0);
  await expect(admin.getByRole("link", { name: /Open chat and reply/ })).toBeVisible();
  // Payments are approved right in the Orders list.
  await admin.goto("/admin/orders?stage=payment");
  const row = admin.locator("tr", { has: admin.locator(`a[href="/admin/orders/${id}"]`) });
  await row.getByRole("button", { name: "Approve payment" }).click();
  await admin.getByRole("button", { name: "Confirm approve" }).click();
  await expect(admin.getByText("Payment approved", { exact: true })).toBeVisible();
  expect((await (await page.request.get(paymentUrl)).json()).verification.status).toBe("VERIFIED");
  // The Payments page is the history, pointing back to Orders.
  await admin.goto("/admin/payments");
  await expect(admin.getByRole("heading", { name: "Payment history" })).toBeVisible();
  await expect(admin.getByRole("link", { name: /Go to Check payment/ })).toBeVisible();
  // Rarely used pages live under Settings.
  await admin.goto("/admin/settings");
  await expect(admin.getByRole("navigation", { name: "More store tools" }).getByRole("link", { name: "Audit Logs" })).toBeVisible();
  await adminContext.close();
});

test("a signed-in customer never sees 'Sign in' in the header, even without the hint cookie", async ({ page }) => {
  await signup(page);
  const header = page.locator("header").first();
  await expect(header.getByText("Sign in", { exact: true })).toHaveCount(0);
  // An older session has no hint cookie: the header must repair itself on the account pages.
  const keep = (await page.context().cookies()).filter((c) => c.name !== "yl-signed-in");
  await page.context().clearCookies();
  await page.context().addCookies(keep);
  await page.goto("/account");
  await expect(page.getByRole("heading", { name: /^Hello,/ })).toBeVisible();
  await expect(header.getByText("Sign in", { exact: true })).toHaveCount(0);
  await expect.poll(async () => (await page.context().cookies()).some((c) => c.name === "yl-signed-in")).toBe(true);
  await page.goto("/");
  await expect(header.getByText("Sign in", { exact: true })).toHaveCount(0);
});
