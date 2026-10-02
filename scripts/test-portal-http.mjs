// Local integration smoke test. Creates clearly labelled QA records; never transfers money.
import { readFileSync, writeFileSync } from "node:fs";
import { randomUUID } from "node:crypto";
import assert from "node:assert/strict";
const base = process.env.PORTAL_TEST_URL || "http://127.0.0.1:3000";
if (!["127.0.0.1", "localhost"].includes(new URL(base).hostname))
  throw new Error("Local test server required");
const customerCookies = new Map(),
  adminCookies = new Map(),
  otherCookies = new Map();
async function call(path, body, jar = customerCookies, expected = 200) {
  const headers = {
    Origin: base,
    Cookie: [...jar].map(([k, v]) => `${k}=${v}`).join("; "),
  };
  if (body && !(body instanceof FormData))
    headers["Content-Type"] = "application/json";
  const r = await fetch(base + path, {
    method: body === undefined ? "GET" : "POST",
    headers,
    body:
      body === undefined
        ? undefined
        : body instanceof FormData
          ? body
          : JSON.stringify(body),
    redirect: "manual",
  });
  for (const cookie of r.headers.getSetCookie()) {
    const pair = cookie.split(";")[0],
      at = pair.indexOf("=");
    jar.set(pair.slice(0, at), pair.slice(at + 1));
  }
  const data = await r.json();
  assert.equal(r.status, expected, `${path}: ${JSON.stringify(data)}`);
  return data;
}
const stamp = Date.now().toString(36),
  username = `qa_${stamp}`,
  password = `Local-QA-${randomUUID()}`;
const order = await call(
  "/api/orders",
  {
    orderType: "GAME",
    productId: "game-1",
    epicUsername: "Portal.QA",
    telegramUsername: "",
    acceptedPolicy: true,
    identityConfirmed: true,
    giftConfirmed: true,
    idempotencyKey: randomUUID(),
  },
  customerCookies,
  201,
);
assert.match(order.nextUrl, /account\/login/);
await call("/api/customer/auth", { action: "signup", username, password });
let payment = await call(`/api/customer/orders/${order.id}/payment`);
assert.equal(payment.order.customerId !== undefined, true);
const chatId = payment.conversationId;
let chat = await call(`/api/conversations/${chatId}`);
assert.equal(chat.canWrite, false);
await call(
  "/api/customer/auth",
  { action: "signup", username: `other_${stamp}`, password },
  otherCookies,
);
await call(`/api/conversations/${chatId}`, undefined, otherCookies, 403);
await call(
  `/api/customer/orders/${order.id}/payment`,
  undefined,
  otherCookies,
  403,
);
payment = await call(`/api/customer/orders/${order.id}/payment`, {
  paymentMethodId: "payment-telebirr",
  reference: `QA-${stamp}`,
});
assert.equal(payment.verification.status, "MANUAL_REVIEW");
const credentials = JSON.parse(
  readFileSync(new URL("../.data/dev-admin.json", import.meta.url), "utf8"),
);
await call(
  "/api/auth/login",
  { email: credentials.email, password: credentials.password },
  adminCookies,
);
await call(
  "/api/admin/portal",
  {
    action: "review-payment",
    verificationId: payment.verification.id,
    approved: true,
    confirmed: true,
    note: "LOCAL QA ONLY: simulated receipt, no money transferred",
  },
  adminCookies,
);
chat = await call(`/api/conversations/${chatId}`);
assert.equal(chat.canWrite, true);
const form = new FormData();
form.set("body", "Local QA: please confirm the delivery steps.");
form.set("clientMessageId", randomUUID());
const message = await call(
  `/api/conversations/${chatId}/messages`,
  form,
  customerCookies,
  201,
);
assert.ok(message.id);
await call(
  "/api/admin/orders",
  {
    orderId: order.id,
    action: "approve-availability",
    confirmed: true,
    note: "LOCAL QA sample product",
  },
  adminCookies,
);
await call(
  "/api/admin/portal",
  {
    action: "delivery",
    conversationId: chatId,
    title: "Local QA delivery",
    instructions: "This is a test delivery, not a redeemable product.",
    code: "QA-NOT-A-REAL-CODE",
    deliveryType: "GAME_CODE",
    clientMessageId: randomUUID(),
  },
  adminCookies,
);
chat = await call(`/api/conversations/${chatId}`);
const delivery = chat.messages.find((m) => m.delivery)?.delivery;
assert.ok(delivery);
assert.equal(JSON.stringify(chat).includes("QA-NOT-A-REAL-CODE"), false);
await call(
  `/api/conversations/${chatId}/deliveries/${delivery.id}`,
  { action: "reveal" },
  otherCookies,
  403,
);
const reveal = await call(
  `/api/conversations/${chatId}/deliveries/${delivery.id}`,
  { action: "reveal" },
);
assert.equal(reveal.code, "QA-NOT-A-REAL-CODE");
await call(`/api/conversations/${chatId}/deliveries/${delivery.id}`, {
  action: "acknowledge",
});
await call(
  "/api/admin/orders",
  {
    orderId: order.id,
    action: "complete",
    confirmed: true,
    note: "LOCAL QA completed",
  },
  adminCookies,
);
await call("/api/customer/auth", { action: "logout" });
await call("/api/customer/auth", { action: "login", username, password });
chat = await call(`/api/conversations/${chatId}`);
assert.equal(chat.order.status, "COMPLETED");
assert.equal(chat.canWrite, false);
assert.ok(chat.messages.some((m) => m.delivery));
// Local test credentials retained only in ignored .data so UI verification can use the same QA account.
writeFileSync(
  new URL("../.data/portal-qa.json", import.meta.url),
  JSON.stringify({ username, password, orderId: order.id, chatId }),
  { mode: 0o600 },
);
console.log(
  JSON.stringify({
    passed: true,
    checks:
      "guest checkout, signup claim, owner isolation, manual payment, chat, availability, encrypted delivery reveal, acknowledgement, completion, sign-out/sign-in history",
    orderId: order.id,
    chatId,
  }),
);
