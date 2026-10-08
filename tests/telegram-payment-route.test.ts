import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { createSeed } from "../src/lib/seed";
import { createOrder } from "../src/lib/orders";
import { attachOrder } from "../src/lib/portal-workflow";
import type { CustomerProfile } from "../src/lib/portal-types";
import type { Order, State } from "../src/lib/types";

const h = vi.hoisted(() => ({
  state: null as unknown as State,
  profile: null as unknown as CustomerProfile,
}));
vi.mock("../src/server/customer-auth", () => ({ requireCustomer: async () => h.profile }));
vi.mock("../src/server/auth", () => ({ assertOrigin: () => undefined }));
vi.mock("../src/server/payment-provider", () => ({ processVerification: async () => undefined }));
vi.mock("../src/server/portal-view", () => ({ paymentView: () => ({ ok: true }) }));
vi.mock("../src/server/gift-facts", () => ({ liveGiftFacts: async () => [] }));
vi.mock("../src/server/repository", () => ({
  consumeRateLimit: async () => undefined,
  readOperationalState: async () => h.state,
  // Like the real one: the change is kept only if the callback does not throw.
  mutateState: async <T>(action: (s: State) => T) => {
    const draft = structuredClone(h.state);
    const result = await action(draft);
    h.state = draft;
    return result;
  },
}));

import { POST } from "../src/app/api/customer/orders/[id]/payment/route";

const TOKEN = "123456:TEST_TOKEN_NOT_REAL";
let order: Order;
let methodId: string;
let fetchMock: ReturnType<typeof vi.fn>;

beforeEach(() => {
  const s = createSeed(),
    now = new Date().toISOString();
  h.profile = {
    id: crypto.randomUUID(),
    authUserId: crypto.randomUUID(),
    username: "abel_t",
    displayName: "Abel T",
    telegramUsername: "",
    phone: "",
    avatarUrl: "",
    googleConnected: false,
    usernamePending: false,
    sessionVersion: 1,
    gamingAccounts: [],
    createdAt: now,
    updatedAt: now,
  };
  s.customerProfiles.push(h.profile);
  order = createOrder(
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
  attachOrder(s, order, h.profile);
  methodId = s.paymentMethods.find((m) => m.isEnabled)!.id;
  h.state = s;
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

const post = (body: unknown) =>
  POST(
    new Request(`http://localhost:3000/api/customer/orders/${order.id}/payment`, {
      method: "POST",
      headers: { origin: "http://localhost:3000", "content-type": "application/json" },
      body: JSON.stringify(body),
    }),
    { params: Promise.resolve({ id: order.id }) },
  );
const submit = (reference: string) => post({ paymentMethodId: methodId, reference });
const telegramCalls = () =>
  fetchMock.mock.calls.filter(([url]) => String(url).startsWith("https://api.telegram.org/"));

describe("Telegram alert on payment submission", () => {
  it("alerts the admin once when a reference is submitted", async () => {
    const res = await submit("det8fjguj4");
    expect(res.status).toBe(200);
    await vi.waitFor(() => expect(telegramCalls()).toHaveLength(1));
    const [url, init] = telegramCalls()[0] as [string, RequestInit];
    expect(url).toBe(`https://api.telegram.org/bot${TOKEN}/sendMessage`);
    const body = JSON.parse(String(init.body));
    expect(body.chat_id).toBe("-1001234567890");
    expect(body.text).toContain("DET8FJGUJ4");
    expect(body.text).toContain(order.orderNumber);
    expect(body.text).toContain(`https://yeneloot.com/admin/orders/${order.id}`);
    expect(h.state.paymentVerifications).toHaveLength(1);
  });

  it("stays quiet when the same reference is sent again", async () => {
    expect((await submit("DET8FJGUJ4")).status).toBe(200);
    await vi.waitFor(() => expect(telegramCalls()).toHaveLength(1));
    expect((await submit("DET8FJGUJ4")).status).toBe(200);
    await new Promise((r) => setTimeout(r, 20));
    expect(telegramCalls()).toHaveLength(1);
    expect(h.state.paymentVerifications).toHaveLength(1);
  });

  it("alerts again for a corrected reference", async () => {
    await submit("DET8FJGUJ4");
    await vi.waitFor(() => expect(telegramCalls()).toHaveLength(1));
    // A reference can be corrected only while it waits for a person; the
    // automatic check is mocked out here, so put it in that state.
    h.state.paymentVerifications[0].status = "MANUAL_REVIEW";
    expect((await submit("DET8FJGUJ5")).status).toBe(200);
    await vi.waitFor(() => expect(telegramCalls()).toHaveLength(2));
    expect(String(JSON.parse(String(telegramCalls()[1][1]!.body)).text)).toContain("DET8FJGUJ5");
  });

  it("does not alert when the submission is refused", async () => {
    const res = await submit("bad ref!");
    expect(res.status).toBeGreaterThanOrEqual(400);
    await new Promise((r) => setTimeout(r, 20));
    expect(telegramCalls()).toHaveLength(0);
    expect(h.state.paymentVerifications).toHaveLength(0);
  });

  it("does not alert when only a payment session is started or cancelled", async () => {
    const started = await post({ action: "start", paymentMethodId: methodId });
    expect(started.status).toBe(200);
    const cancelled = await post({ action: "cancel" });
    expect(cancelled.status).toBe(200);
    await new Promise((r) => setTimeout(r, 20));
    expect(telegramCalls()).toHaveLength(0);
  });

  it("still succeeds, and the payment is recorded, when Telegram is down", async () => {
    fetchMock.mockRejectedValue(new TypeError("fetch failed"));
    const res = await submit("DET8FJGUJ4");
    expect(res.status).toBe(200);
    expect(h.state.paymentVerifications).toHaveLength(1);
    expect(h.state.orders.find((o) => o.id === order.id)?.status).toBe("PAYMENT_REVIEW");
  });

  it("still succeeds when Telegram refuses the message", async () => {
    fetchMock.mockResolvedValue(
      new Response('{"ok":false,"description":"Forbidden: bot was blocked"}', { status: 403 }),
    );
    const res = await submit("DET8FJGUJ4");
    expect(res.status).toBe(200);
    expect(h.state.paymentVerifications).toHaveLength(1);
  });

  it("does not wait for a Telegram request that never answers", async () => {
    fetchMock.mockImplementation(() => new Promise<Response>(() => undefined));
    const res = await submit("DET8FJGUJ4");
    expect(res.status).toBe(200);
    expect(h.state.paymentVerifications).toHaveLength(1);
  });

  it("works with no Telegram settings at all", async () => {
    vi.stubEnv("TELEGRAM_BOT_TOKEN", "");
    vi.stubEnv("TELEGRAM_ADMIN_CHAT_ID", "");
    const res = await submit("DET8FJGUJ4");
    expect(res.status).toBe(200);
    await new Promise((r) => setTimeout(r, 20));
    expect(telegramCalls()).toHaveLength(0);
    expect(h.state.paymentVerifications).toHaveLength(1);
  });
});
