import { beforeEach, describe, expect, it, vi } from "vitest";
import { randomUUID } from "node:crypto";
import { createSeed } from "../src/lib/seed";
import { createOrder, updateOrder } from "../src/lib/orders";
import { approveAvailability } from "../src/lib/manual-workflow";
import {
  activeFriendship,
  assignSeller,
  confirmUnverifiedFriendship,
  isUnverifiedFriendship,
  recordFriendship,
  recordUnverifiedFriendship,
  UNVERIFIED_FRIENDSHIP_MARKER,
} from "../src/lib/epic-workflow";
import type { State } from "../src/lib/types";
import type { CheckoutInput } from "../src/lib/validation";

const holder = vi.hoisted(() => ({
  state: null as unknown as State,
  customerId: "customer-1",
  epic: { configured: false } as { configured: boolean },
  check: null as unknown,
}));
vi.mock("next/headers", () => ({
  cookies: async () => ({ get: () => undefined }),
}));
vi.mock("../src/server/auth", () => ({ assertOrigin: () => undefined }));
vi.mock("../src/server/customer-auth", () => ({
  currentCustomer: async () => ({ id: holder.customerId }),
}));
vi.mock("../src/server/repository", () => ({
  consumeRateLimit: async () => undefined,
  mutateState: async (fn: (s: State) => unknown) => fn(holder.state),
  readOperationalState: async () => holder.state,
}));
vi.mock("../src/server/epic/auth-client", () => ({
  getEpicBotCredentials: () => ({ isConfigured: holder.epic.configured }),
}));
vi.mock("../src/server/epic/friends-service", () => ({
  checkCustomerFriendship: async () => holder.check,
}));
import { POST as friendshipRoute } from "../src/app/api/orders/[id]/friendship/route";

const now = new Date("2026-09-20T12:00:00Z");
const hours = (n: number) => new Date(now.getTime() + n * 3600000);
const input = (): CheckoutInput => ({
  orderType: "FORTNITE_GIFT",
  productId: "v2:/mock-shop-1",
  epicUsername: "Exact.Player",
  telegramUsername: "example_player",
  acceptedPolicy: true,
  identityConfirmed: true,
  giftConfirmed: true,
  idempotencyKey: randomUUID(),
});
function setup() {
  const s = createSeed();
  s.orders = [];
  s.gamingIdentities = [];
  s.orderRequirements = [];
  s.friendshipRequests = [];
  s.sellerAssignments = [];
  s.giftFulfillments = [];
  const o = createOrder(s, input(), "private-token", now);
  assignSeller(s, o, "seller-1", null, "Initial", false, now);
  const r = activeFriendship(s, o)!;
  const form = (sentAt: string) => ({
    sellerAccountId: "seller-1",
    friendshipId: r.id,
    sentAt,
    confirmed: true,
  });
  return { s, o, r, form };
}
const verify = (s: State, orderId: string, at: Date, note?: string) =>
  updateOrder(s, { orderId, action: "verify-friendship", note }, s.staff[0], at);

describe("customer-claimed friendship times (Epic could not be asked)", () => {
  it("records the request as sent now, keeps it WAITING and keeps the claim only as a note", () => {
    const { s, o, r, form } = setup();
    const claimed = hours(-60).toISOString(); // would satisfy the 48h wait
    recordUnverifiedFriendship(s, o, form(claimed), now);
    expect(r.sentAt).toBe(now.toISOString());
    expect(r.status).toBe("WAITING");
    expect(r.estimatedEligibleAt).toBe(hours(48).toISOString());
    expect(o.status).toBe("WAITING_FOR_FRIENDSHIP");
    expect(o.estimatedEligibilityAt).toBe(hours(48).toISOString());
    expect(isUnverifiedFriendship(o)).toBe(true);
    expect(o.adminNotes).toContain(UNVERIFIED_FRIENDSHIP_MARKER);
    expect(o.adminNotes).toContain(claimed);
    // Compare with the old behaviour of a trusted time.
    const trusted = setup();
    recordFriendship(trusted.s, trusted.o, trusted.form(claimed), now);
    expect(activeFriendship(trusted.s, trusted.o)!.status).toBe("READY_FOR_CHECK");
  });

  it("rejects impossible claims (future or older than a year)", () => {
    const { s, o, form } = setup();
    expect(() =>
      recordUnverifiedFriendship(s, o, form(hours(3).toISOString()), now),
    ).toThrow(/valid past/);
    expect(() =>
      recordUnverifiedFriendship(s, o, form(hours(-24 * 400).toISOString()), now),
    ).toThrow(/valid past/);
  });

  it("cannot be verified by the claim: the wait still counts from confirmation", () => {
    const { s, o, form } = setup();
    recordUnverifiedFriendship(s, o, form(hours(-60).toISOString()), now);
    expect(() => verify(s, o.id, hours(2), "Checked on Epic")).toThrow(
      /waiting period/,
    );
  });

  it("needs a real staff note to verify manually once the wait is over", () => {
    const { s, o, r, form } = setup();
    recordUnverifiedFriendship(s, o, form(hours(-60).toISOString()), now);
    const later = hours(49);
    // No note, an empty note, and the pre-filled admin notes box unchanged.
    expect(() => verify(s, o.id, later)).toThrow(/Add a note/);
    expect(() => verify(s, o.id, later, "   ")).toThrow(/Add a note/);
    expect(() => verify(s, o.id, later, o.adminNotes)).toThrow(/Add a note/);
    expect(r.status).toBe("WAITING");
    expect(o.friendshipVerifiedAt).toBeNull();
    // A real explanation (typed under the pre-filled notes) works.
    verify(
      s,
      o.id,
      later,
      `${o.adminNotes}\nSaw the customer in the bot's friend list on Epic.`,
    );
    expect(r.status).toBe("VERIFIED");
    expect(o.friendshipVerifiedAt).toBe(later.toISOString());
    expect(o.adminNotes).toContain("[FRIENDSHIP VERIFIED MANUALLY]");
    expect(o.adminNotes).toContain("Saw the customer in the bot's friend list");
  });

  it("a staff-recorded friendship still verifies without a note", () => {
    const { s, o, r, form } = setup();
    recordFriendship(s, o, form(now.toISOString()), now);
    expect(isUnverifiedFriendship(o)).toBe(false);
    approveAvailability(s, o, s.staff[0], true, "ok", now);
    verify(s, o.id, hours(49));
    expect(r.status).toBe("VERIFIED");
  });

  it("a live Epic re-check replaces the claim with Epic's own age and clears the flag", () => {
    const { s, o, r, form } = setup();
    recordUnverifiedFriendship(s, o, form(hours(-60).toISOString()), now);
    const later = hours(5);
    confirmUnverifiedFriendship(s, o, hours(-55).toISOString(), later);
    expect(r.sentAt).toBe(hours(-55).toISOString());
    expect(r.status).toBe("READY_FOR_CHECK");
    expect(o.status).toBe("READY_FOR_VERIFICATION");
    expect(isUnverifiedFriendship(o)).toBe(false);
    // Epic confirmed it, so verification needs no note.
    verify(s, o.id, later);
    expect(r.status).toBe("VERIFIED");
    expect(() =>
      confirmUnverifiedFriendship(s, o, later.toISOString(), later),
    ).toThrow(/does not need/);
  });
});

describe("customer friendship route", () => {
  const post = (id: string, sentAt: string) =>
    friendshipRoute(
      new Request(`http://localhost:3000/api/orders/${id}/friendship`, {
        method: "POST",
        headers: { "content-type": "application/json" },
        body: JSON.stringify({
          sellerAccountId: "seller-1",
          friendshipId: activeFriendship(holder.state, holder.state.orders[0])!.id,
          confirmed: true,
          sentAt,
        }),
      }),
      { params: Promise.resolve({ id }) },
    );

  beforeEach(() => {
    const { s, o } = setup();
    o.customerId = holder.customerId;
    holder.state = s;
    holder.epic.configured = false;
    holder.check = null;
  });

  it("does not trust the customer's time when Epic is not configured", async () => {
    const o = holder.state.orders[0];
    const response = await post(o.id, new Date(Date.now() - 80 * 3600000).toISOString());
    expect(response.status).toBe(200);
    const r = activeFriendship(holder.state, o)!;
    expect(r.status).toBe("WAITING");
    expect(Date.parse(r.sentAt!)).toBeGreaterThan(Date.now() - 60000);
    expect(isUnverifiedFriendship(o)).toBe(true);
    expect(o.friendshipVerifiedAt).toBeNull();
    // Re-confirming cannot move it along while Epic still cannot answer.
    holder.epic.configured = true;
    holder.check = { status: "SERVICE_UNAVAILABLE", botUsername: "Bot" };
    const again = await post(o.id, new Date(Date.now() - 80 * 3600000).toISOString());
    expect(again.status).toBe(409);
    expect(isUnverifiedFriendship(o)).toBe(true);
  });

  it("does not trust the customer's time when Epic gives no usable answer", async () => {
    holder.epic.configured = true;
    holder.check = { status: "SERVICE_UNAVAILABLE", botUsername: "Bot" };
    const o = holder.state.orders[0];
    expect(
      (await post(o.id, new Date(Date.now() - 80 * 3600000).toISOString())).status,
    ).toBe(200);
    expect(activeFriendship(holder.state, o)!.status).toBe("WAITING");
    expect(isUnverifiedFriendship(o)).toBe(true);
  });

  it("uses Epic's age when Epic answers, and a later live re-check clears an unverified claim", async () => {
    // First: unverifiable.
    const o = holder.state.orders[0];
    await post(o.id, new Date(Date.now() - 80 * 3600000).toISOString());
    expect(isUnverifiedFriendship(o)).toBe(true);
    // Then Epic can answer: the friendship is 60h old.
    holder.epic.configured = true;
    holder.check = { status: "ELIGIBLE", botUsername: "Bot", elapsedHours: 60 };
    const response = await post(o.id, new Date().toISOString());
    expect(response.status).toBe(200);
    const r = activeFriendship(holder.state, o)!;
    expect(isUnverifiedFriendship(o)).toBe(false);
    expect(r.status).toBe("VERIFIED");
    const ageHours = (Date.now() - Date.parse(r.sentAt!)) / 3600000;
    expect(ageHours).toBeGreaterThan(59.9);
    expect(ageHours).toBeLessThan(60.1);
  });

  it("records Epic's age (not the customer's) for a first confirmation Epic can answer", async () => {
    holder.epic.configured = true;
    holder.check = { status: "WAITING_PERIOD", botUsername: "Bot", elapsedHours: 3 };
    const o = holder.state.orders[0];
    await post(o.id, new Date(Date.now() - 80 * 3600000).toISOString());
    const r = activeFriendship(holder.state, o)!;
    expect(r.status).toBe("WAITING");
    expect(isUnverifiedFriendship(o)).toBe(false);
    const ageHours = (Date.now() - Date.parse(r.sentAt!)) / 3600000;
    expect(ageHours).toBeGreaterThan(2.9);
    expect(ageHours).toBeLessThan(3.1);
  });
});
