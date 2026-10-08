import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { createSeed } from "../src/lib/seed";
import { createOrder } from "../src/lib/orders";
import { attachOrder, submitPayment } from "../src/lib/portal-workflow";
import type { CustomerProfile } from "../src/lib/portal-types";
import {
  formatPaymentAlert,
  paymentAlertPayload,
  queueTelegramPaymentAlert,
  sendTelegramPaymentAlert,
  type PaymentAlertPayload,
} from "../src/server/telegram-notifications";

const TOKEN = "123456:TEST_TOKEN_NOT_REAL";
const payload = (over: Partial<PaymentAlertPayload> = {}): PaymentAlertPayload => ({
  orderNumber: "YL-42",
  orderId: "order-42",
  productTitle: "Alan Wake 2",
  amountEtb: 4210.4,
  paymentMethodName: "Telebirr",
  transactionReference: "DET8FJGUJ4",
  ...over,
});
const sent = (fetchMock: ReturnType<typeof vi.fn>) => {
  const [url, init] = fetchMock.mock.calls[0] as [string, RequestInit];
  return { url, init, body: JSON.parse(String(init.body)) as Record<string, unknown> };
};

let fetchMock: ReturnType<typeof vi.fn>;
beforeEach(() => {
  fetchMock = vi.fn(async () => new Response('{"ok":true}', { status: 200 }));
  vi.stubGlobal("fetch", fetchMock);
  vi.stubEnv("TELEGRAM_BOT_TOKEN", TOKEN);
  vi.stubEnv("TELEGRAM_ADMIN_CHAT_ID", "-1001234567890");
  vi.stubEnv("APP_URL", "https://yeneloot.com");
  vi.spyOn(console, "error").mockImplementation(() => undefined);
  vi.spyOn(console, "warn").mockImplementation(() => undefined);
});
afterEach(() => {
  vi.unstubAllGlobals();
  vi.unstubAllEnvs();
  vi.restoreAllMocks();
});

describe("sendTelegramPaymentAlert", () => {
  it("posts one message to the Bot API with the chat, text and a timeout", async () => {
    await sendTelegramPaymentAlert(payload());
    expect(fetchMock).toHaveBeenCalledTimes(1);
    const { url, init, body } = sent(fetchMock);
    expect(url).toBe(`https://api.telegram.org/bot${TOKEN}/sendMessage`);
    expect(init.method).toBe("POST");
    expect(init.signal).toBeInstanceOf(AbortSignal);
    expect(body.chat_id).toBe("-1001234567890");
    expect(body.parse_mode).toBe("HTML");
    expect(String(body.text)).toContain("DET8FJGUJ4");
    expect(String(body.text)).toContain("YL-42");
  });

  it("does nothing, and does not throw, when it is not configured", async () => {
    vi.stubEnv("TELEGRAM_BOT_TOKEN", "");
    await expect(sendTelegramPaymentAlert(payload())).resolves.toBeUndefined();
    vi.stubEnv("TELEGRAM_BOT_TOKEN", TOKEN);
    vi.stubEnv("TELEGRAM_ADMIN_CHAT_ID", "  ");
    await expect(sendTelegramPaymentAlert(payload())).resolves.toBeUndefined();
    expect(fetchMock).not.toHaveBeenCalled();
  });

  it("swallows a network error and never logs the bot token", async () => {
    fetchMock.mockRejectedValue(
      new TypeError(`fetch failed for https://api.telegram.org/bot${TOKEN}/sendMessage`),
    );
    await expect(sendTelegramPaymentAlert(payload())).resolves.toBeUndefined();
    expect(JSON.stringify(vi.mocked(console.error).mock.calls)).not.toContain(TOKEN);
    expect(console.error).toHaveBeenCalledTimes(1);
  });

  it("swallows a timeout", async () => {
    fetchMock.mockRejectedValue(new DOMException("The operation timed out", "TimeoutError"));
    await expect(sendTelegramPaymentAlert(payload())).resolves.toBeUndefined();
    expect(JSON.stringify(vi.mocked(console.error).mock.calls)).toContain("TimeoutError");
  });

  it("logs only the status and Telegram's description when it refuses", async () => {
    fetchMock.mockResolvedValue(
      new Response('{"ok":false,"description":"Bad Request: chat not found"}', { status: 400 }),
    );
    await expect(sendTelegramPaymentAlert(payload())).resolves.toBeUndefined();
    const logged = JSON.stringify(vi.mocked(console.error).mock.calls);
    expect(logged).toContain("400");
    expect(logged).toContain("chat not found");
    expect(logged).not.toContain(TOKEN);
  });

  it("survives an answer that is not JSON", async () => {
    fetchMock.mockResolvedValue(new Response("<html>bad gateway</html>", { status: 502 }));
    await expect(sendTelegramPaymentAlert(payload())).resolves.toBeUndefined();
  });

  it("survives a payload it cannot format", async () => {
    await expect(
      sendTelegramPaymentAlert(null as unknown as PaymentAlertPayload),
    ).resolves.toBeUndefined();
  });
});

describe("formatPaymentAlert", () => {
  it("shows the order, amount, method and reference", () => {
    const text = formatPaymentAlert(payload());
    expect(text).toContain("<b>Order:</b> YL-42");
    expect(text).toContain("<b>Product:</b> Alan Wake 2");
    expect(text).toContain("<b>Amount:</b> 4,210 ETB");
    expect(text).toContain("<b>Method:</b> Telebirr");
    expect(text).toContain("<b>Reference:</b> <code>DET8FJGUJ4</code>");
    expect(text).toContain('<a href="https://yeneloot.com/admin/orders/order-42">');
  });

  it("leaves out every optional line that is empty", () => {
    const text = formatPaymentAlert(payload());
    for (const label of ["Customer", "Email", "Telegram", "Phone", "Epic username"])
      expect(text).not.toContain(`<b>${label}:</b>`);
  });

  it("includes the optional customer details and one @ for the Telegram name", () => {
    const text = formatPaymentAlert(
      payload({
        customerName: "Abel T",
        customerEmail: "abel@example.com",
        telegramUsername: "@@abel_t",
        phoneNumber: "+251911000000",
        epicUsername: "AbelEpic",
      }),
    );
    expect(text).toContain("<b>Customer:</b> Abel T");
    expect(text).toContain("<b>Email:</b> abel@example.com");
    expect(text).toContain("<b>Telegram:</b> @abel_t");
    expect(text).toContain("<b>Phone:</b> +251911000000");
    expect(text).toContain("<b>Epic username:</b> AbelEpic");
  });

  it("escapes markup and keeps line breaks out of customer values", () => {
    const text = formatPaymentAlert(
      payload({
        productTitle: "<b>Fake</b> & co",
        customerName: "Eve\n<script>",
        transactionReference: "A<B>&C",
      }),
    );
    expect(text).toContain("&lt;b&gt;Fake&lt;/b&gt; &amp; co");
    expect(text).toContain("<b>Customer:</b> Eve &lt;script&gt;");
    expect(text).toContain("<code>A&lt;B&gt;&amp;C</code>");
    expect(text).not.toContain("<script>");
  });

  it("drops the link when APP_URL is missing or not http(s)", () => {
    expect(formatPaymentAlert(payload(), "")).not.toContain("<a ");
    expect(formatPaymentAlert(payload(), "javascript:alert(1)")).not.toContain("<a ");
  });

  it("stays under Telegram's message limit", () => {
    const long = "x".repeat(10000);
    const text = formatPaymentAlert(
      payload({
        productTitle: long,
        customerName: long,
        customerEmail: long,
        telegramUsername: long,
        phoneNumber: long,
        epicUsername: long,
        paymentMethodName: long,
      }),
    );
    expect(text.length).toBeLessThanOrEqual(4096);
  });
});

describe("queueTelegramPaymentAlert", () => {
  it("returns at once, sends in the background and never throws outside a request", async () => {
    let release!: () => void;
    fetchMock.mockImplementation(
      () =>
        new Promise<Response>((resolve) => {
          release = () => resolve(new Response("{}", { status: 200 }));
        }),
    );
    expect(() => queueTelegramPaymentAlert(payload())).not.toThrow();
    await vi.waitFor(() => expect(fetchMock).toHaveBeenCalledTimes(1));
    release();
  });

  it("stays quiet when Telegram is down", async () => {
    fetchMock.mockRejectedValue(new Error("offline"));
    expect(() => queueTelegramPaymentAlert(payload())).not.toThrow();
    await vi.waitFor(() => expect(console.error).toHaveBeenCalled());
  });
});

function recorded() {
  const s = createSeed(),
    now = new Date().toISOString();
  const profile: CustomerProfile = {
    id: crypto.randomUUID(),
    authUserId: crypto.randomUUID(),
    username: "abel_t",
    displayName: "Abel T",
    telegramUsername: "@abel_profile",
    phone: "+251911000000",
    avatarUrl: "",
    googleConnected: false,
    usernamePending: false,
    sessionVersion: 1,
    gamingAccounts: [],
    createdAt: now,
    updatedAt: now,
  };
  s.customerProfiles.push(profile);
  const order = createOrder(
    s,
    {
      orderType: "GAME" as const,
      productId: "game-1",
      epicUsername: "AbelEpic",
      telegramUsername: "",
      acceptedPolicy: true,
      identityConfirmed: true,
      giftConfirmed: true,
      idempotencyKey: crypto.randomUUID(),
    },
    "token",
  );
  attachOrder(s, order, profile);
  const method = s.paymentMethods.find((m) => m.isEnabled)!;
  const verification = submitPayment(s, order.id, profile.id, method.id, "det8fjguj4");
  return { s, profile, order, method, verification };
}

describe("paymentAlertPayload", () => {
  it("describes the payment that was just recorded", () => {
    const { s, profile, order, method, verification } = recorded();
    expect(paymentAlertPayload(s, verification, profile)).toEqual({
      orderNumber: order.orderNumber,
      orderId: order.id,
      productTitle: order.productTitleSnapshot,
      amountEtb: verification.expectedAmountEtb,
      paymentMethodName: method.name,
      transactionReference: "DET8FJGUJ4",
      customerName: "Abel T",
      customerEmail: undefined,
      telegramUsername: "@abel_profile",
      phoneNumber: "+251911000000",
      epicUsername: "AbelEpic",
    });
  });

  it("falls back to the account username and prefers the order's own contact details", () => {
    const { s, profile, order, verification } = recorded();
    order.telegramUsername = "@order_tg";
    order.phone = "0922000000";
    order.email = "buyer@example.com";
    const alert = paymentAlertPayload(s, verification, { ...profile, displayName: "" });
    expect(alert).toMatchObject({
      customerName: "abel_t",
      telegramUsername: "@order_tg",
      phoneNumber: "0922000000",
      customerEmail: "buyer@example.com",
    });
  });

  it("returns nothing, and never throws, when the data is not there", () => {
    const { s, profile, verification } = recorded();
    expect(paymentAlertPayload({ ...s, orders: [] }, verification, profile)).toBeUndefined();
    expect(
      paymentAlertPayload(
        { orders: undefined, paymentMethods: undefined } as unknown as typeof s,
        verification,
        profile,
      ),
    ).toBeUndefined();
  });
});
