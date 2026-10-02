import { approveAvailability } from "../src/lib/manual-workflow";
import { describe, it, expect } from "vitest";
import { randomUUID } from "node:crypto";
import { createSeed } from "../src/lib/seed";
import { createOrder, updateOrder } from "../src/lib/orders";
import {
  activeFriendship,
  assignSeller,
  recordFriendship,
  suggestSellerEpicAccount,
  orderRequirements,
  canProceedToPayment,
  orderMatchesSearch,
  productRequirements,
} from "../src/lib/epic-workflow";
import { validateEpicDelete, validateEpicSave } from "../src/lib/epic-admin";
import {
  buildCommunicationMessage,
  communicationUrl,
} from "../src/lib/business";
import type { CheckoutInput } from "../src/lib/validation";
const now = new Date("2026-09-20T12:00:00Z");
const state = () => {
  const s = createSeed();
  s.orders = [];
  s.gamingIdentities = [];
  s.orderRequirements = [];
  s.friendshipRequests = [];
  s.sellerAssignments = [];
  s.giftFulfillments = [];
  return s;
};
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
const make = () => {
  const s = state(),
    o = createOrder(s, input(), "private-token", now);
  return { s, o };
};
describe("shared Epic order workflow", () => {
  it("requires an independently entered Epic name, identity review and gifting acceptance", () => {
    for (const patch of [
      { epicUsername: "" },
      { epicUsername: "ab" },
      { epicUsername: "http://bad" },
      { identityConfirmed: false },
      { giftConfirmed: false },
    ])
      expect(() =>
        createOrder(state(), { ...input(), ...patch }, "token", now),
      ).toThrow();
  });
  it("permits an Epic-only order", () => {
    const { s, o } = make();
    expect(s.gamingIdentities.filter((i) => i.orderId === o.id)).toHaveLength(
      1,
    );
  });
  it.each(["PLAYSTATION", "XBOX", "NINTENDO", "STEAM"])(
    "persists optional %s separately",
    (code) => {
      const s = state(),
        platform = s.identityPlatforms.find((p) => p.code === code)!;
      const o = createOrder(
        s,
        {
          ...input(),
          linkedIdentities: [
            { platformId: platform.id, username: "DifferentName" },
          ],
        },
        "token",
        now,
      );
      expect(
        s.gamingIdentities
          .filter((i) => i.orderId === o.id)
          .map((i) => i.username),
      ).toEqual(["Exact.Player", "DifferentName"]);
    },
  );
  it("supports multiple identities and custom Other platform snapshots", () => {
    const s = state(),
      o = createOrder(
        s,
        {
          ...input(),
          linkedIdentities: [
            { platformId: "identity-playstation", username: "PSNPlayer" },
            { platformId: "identity-xbox", username: "XboxPlayer" },
            {
              platformId: "identity-other",
              username: "OtherPlayer",
              customPlatformName: "Example Console",
            },
          ],
        },
        "token",
        now,
      );
    s.identityPlatforms[1].name = "Renamed";
    const identities = s.gamingIdentities.filter((i) => i.orderId === o.id);
    expect(identities[1].platformNameSnapshot).toBe("PlayStation / PSN");
    expect(identities[3].customPlatformName).toBe("Example Console");
    expect(identities[0].username).toBe("Exact.Player");
  });
  it("rejects missing Other label, duplicate platforms and disabled identities", () => {
    for (const linked of [
      [{ platformId: "identity-other", username: "SomePlayer" }],
      [
        { platformId: "identity-xbox", username: "A" },
        { platformId: "identity-xbox", username: "B" },
      ],
      [{ platformId: "missing", username: "Player" }],
    ])
      expect(() =>
        createOrder(
          state(),
          { ...input(), linkedIdentities: linked },
          "token",
          now,
        ),
      ).toThrow();
    const s = state();
    s.identityPlatforms.find((p) => p.code === "XBOX")!.isEnabled = false;
    expect(() =>
      createOrder(
        s,
        {
          ...input(),
          linkedIdentities: [
            { platformId: "identity-xbox", username: "OtherPlayer" },
          ],
        },
        "token",
        now,
      ),
    ).toThrow("unavailable");
  });
  it("defaults to manual assignment while preserving a suggestion", () => {
    const { s, o } = make();
    expect(s.settings.sellerAssignmentMode).toBe("MANUAL");
    expect(o.sellerAccountId).toBeNull();
    expect(orderRequirements(s, o).suggestedSellerAccountId).toBe("seller-1");
    expect(canProceedToPayment(s, o)).toBe(false);
  });
  it("auto assigns only when configured and saves the seller username snapshot", () => {
    const s = state();
    s.settings.sellerAssignmentMode = "AUTO_ASSIGN";
    const o = createOrder(s, input(), "token", now);
    expect(o.sellerAccountId).toBe("seller-1");
    expect(activeFriendship(s, o)?.sellerDisplayNameSnapshot).toBe(
      "YeneLootSeller01",
    );
    s.sellerAccounts[0].displayName = "RenamedAccount";
    expect(activeFriendship(s, o)?.sellerDisplayNameSnapshot).toBe(
      "YeneLootSeller01",
    );
  });
  it.each([
    "disabled",
    "paused",
    "unavailable",
    "maintenance",
    "not-accepting",
    "region",
  ])("excludes %s seller accounts", (condition) => {
    const s = state(),
      a = s.sellerAccounts[0];
    if (condition === "disabled") a.isEnabled = false;
    if (condition === "paused") a.status = "PAUSED";
    if (condition === "unavailable") a.status = "UNAVAILABLE";
    if (condition === "maintenance") a.status = "MAINTENANCE";
    if (condition === "not-accepting") a.acceptNewOrders = false;
    if (condition === "region") a.region = "US";
    expect(
      suggestSellerEpicAccount(s, { customerRegion: "ET" }, now)?.id,
    ).not.toBe(a.id);
  });
  it("uses workload then recent gifts then priority", () => {
    const s = state();
    s.sellerAccounts[2].priority = 1000;
    expect(suggestSellerEpicAccount(s, { customerRegion: null }, now)?.id).toBe(
      "seller-3",
    );
    const o = createOrder(s, input(), "token", now);
    assignSeller(s, o, "seller-3", "admin", "test", false, now);
    expect(suggestSellerEpicAccount(s, { customerRegion: null }, now)?.id).toBe(
      "seller-1",
    );
    s.giftFulfillments.push({
      id: "gift",
      orderId: o.id,
      sellerAccountId: "seller-1",
      giftedAt: now.toISOString(),
      fulfillmentType: "EPIC_GIFT",
    });
    expect(suggestSellerEpicAccount(s, { customerRegion: null }, now)?.id).toBe(
      "seller-2",
    );
  });
  it("saves an unassigned order if no eligible account exists", () => {
    const s = state();
    s.sellerAccounts.forEach((a) => (a.isEnabled = false));
    s.settings.sellerAssignmentMode = "AUTO_ASSIGN";
    const o = createOrder(s, input(), "token", now);
    expect(o.sellerAccountId).toBeNull();
    expect(orderRequirements(s, o).suggestedSellerAccountId).toBeNull();
  });
  it("does not accept seller selection or a timestamp during initial checkout", () => {
    expect(() =>
      createOrder(
        state(),
        {
          ...input(),
          sellerAccountId: "seller-1",
          friendRequestSentAt: now.toISOString(),
        },
        "token",
        now,
      ),
    ).toThrow("after order creation");
  });
  it("pins the configured wait and requires explicit seller change confirmation", () => {
    const { s, o } = make();
    assignSeller(s, o, "seller-1", "admin", "Initial", false, now);
    const first = activeFriendship(s, o)!;
    s.settings.friendshipWaitHours = 72;
    recordFriendship(
      s,
      o,
      {
        sellerAccountId: "seller-1",
        friendshipId: first.id,
        sentAt: now.toISOString(),
        confirmed: true,
      },
      now,
    );
    expect(first.estimatedEligibleAt).toBe("2026-09-22T12:00:00.000Z");
    approveAvailability(
      s,
      o,
      s.staff[0],
      true,
      "Test availability",
      new Date(),
    );
    expect(canProceedToPayment(s, o)).toBe(true);
    expect(() =>
      assignSeller(s, o, "seller-2", "admin", "Move", false, now),
    ).toThrow("Confirm");
    assignSeller(s, o, "seller-2", "admin", "Account maintenance", true, now);
    expect(first.status).toBe("REPLACED");
    expect(first.sentAt).toBe(now.toISOString());
    expect(activeFriendship(s, o)?.sentAt).toBeNull();
    expect(o.estimatedEligibilityAt).toBeNull();
    expect(canProceedToPayment(s, o)).toBe(false);
    expect(s.sellerAssignments.at(-1)?.previousSellerAccountId).toBe(
      "seller-1",
    );
    expect(() =>
      recordFriendship(
        s,
        o,
        {
          sellerAccountId: "seller-1",
          friendshipId: first.id,
          sentAt: now.toISOString(),
          confirmed: true,
        },
        now,
      ),
    ).toThrow("changed");
  });
  it("rejects a stale friendship form even after switching back to the same account", () => {
    const { s, o } = make();
    assignSeller(s, o, "seller-1", null, "Initial", false, now);
    const old = activeFriendship(s, o)!;
    assignSeller(s, o, "seller-2", "admin", "Move", true, now);
    assignSeller(s, o, "seller-1", "admin", "Return", true, now);
    expect(() =>
      recordFriendship(
        s,
        o,
        {
          sellerAccountId: "seller-1",
          friendshipId: old.id,
          sentAt: now.toISOString(),
          confirmed: true,
        },
        now,
      ),
    ).toThrow("changed");
  });
  it("wait completion never verifies automatically; manual checks gate fulfillment", () => {
    const { s, o } = make();
    assignSeller(s, o, "seller-1", null, "Initial", false, now);
    const r = activeFriendship(s, o)!;
    recordFriendship(
      s,
      o,
      {
        sellerAccountId: "seller-1",
        friendshipId: r.id,
        sentAt: now.toISOString(),
        confirmed: true,
      },
      now,
    );
    expect(() =>
      updateOrder(
        s,
        { orderId: o.id, action: "verify-friendship" },
        s.staff[0],
        now,
      ),
    ).toThrow("waiting period");
    approveAvailability(s, o, s.staff[0], true, "Availability checked", now);
    updateOrder(
      s,
      { orderId: o.id, action: "verify-payment" },
      s.staff[0],
      now,
    );
    expect(() =>
      updateOrder(s, { orderId: o.id, action: "complete" }, s.staff[0], now),
    ).toThrow("friendship");
    const later = new Date("2026-09-22T12:01:00Z");
    expect(r.status).toBe("WAITING");
    updateOrder(
      s,
      { orderId: o.id, action: "verify-friendship" },
      s.staff[0],
      later,
    );
    updateOrder(s, { orderId: o.id, action: "complete" }, s.staff[0], later);
    expect(o.status).toBe("COMPLETED");
    expect(r.status).toBe("VERIFIED");
  });
  it("resolves product overrides and configurable wait duration", () => {
    const s = state();
    s.settings.friendshipWaitHours = 24;
    s.requirementConfigs.push({
      ...s.requirementConfigs[1],
      id: "override",
      productId: s.games[0].id,
      productType: "GAME",
      fulfillmentMode: "MANUAL",
      requireFriendRequest: true,
      requireFriendshipWait: true,
    });
    expect(
      productRequirements(s, "GAME", s.games[0].id, "MANUAL").configId,
    ).toBe("override");
    const o = createOrder(s, input(), "token", now);
    assignSeller(s, o, "seller-1", null, "Initial", false, now);
    recordFriendship(
      s,
      o,
      {
        sellerAccountId: "seller-1",
        friendshipId: activeFriendship(s, o)!.id,
        sentAt: now.toISOString(),
        confirmed: true,
      },
      now,
    );
    expect(o.estimatedEligibilityAt).toBe("2026-09-21T12:00:00.000Z");
  });
  it("searches all gaming identities, seller snapshots, Telegram and order numbers", () => {
    const { s, o } = make();
    s.gamingIdentities.push({
      id: "x",
      orderId: o.id,
      platformId: "identity-xbox",
      username: "DifferentXbox",
      platformNameSnapshot: "Xbox",
      isPrimary: false,
      customPlatformName: null,
      createdAt: now.toISOString(),
    });
    assignSeller(s, o, "seller-1", null, "Initial", false, now);
    for (const q of [
      "exact.player",
      "differentxbox",
      "yenelootseller01",
      "example_player",
      o.orderNumber,
    ])
      expect(orderMatchesSearch(s, o, q)).toBe(true);
  });
  it("messages contain identities and account snapshots, exclude private fields and encode safely", () => {
    const { s, o } = make();
    assignSeller(s, o, "seller-1", null, "Initial", false, now);
    o.adminNotes = "SECRET_ADMIN_NOTE";
    const message = buildCommunicationMessage(
      o,
      s.settings.storeName,
      s.gamingIdentities,
      activeFriendship(s, o),
    );
    expect(message).toContain("Epic Games: Exact.Player");
    expect(message).toContain("YeneLootSeller01");
    expect(message).not.toMatch(
      /SECRET_ADMIN_NOTE|private-token|accessTokenHash/,
    );
    const url = communicationUrl(s.contactMethods[0], message);
    expect(new URL(url).searchParams.get("text")).toBe(message);
  });
  it("archives historical sellers and preserves Epic identity configuration", () => {
    const { s, o } = make();
    assignSeller(s, o, "seller-1", null, "Initial", false, now);
    expect(() =>
      validateEpicDelete(s, "sellerAccounts", "seller-1", true),
    ).toThrow("history");
    expect(() =>
      validateEpicDelete(s, "sellerAccounts", "seller-3", false),
    ).toThrow("Confirm");
    expect(() =>
      validateEpicSave(
        s,
        "identityPlatforms",
        { ...s.identityPlatforms[0], isEnabled: false },
        s.identityPlatforms[0],
      ),
    ).toThrow("enabled");
  });
  it("hides account from customers when isHidden is true and shows when false", () => {
    const s = state();
    const target = s.sellerAccounts[0];
    expect(target).toBeDefined();

    // When not hidden, it is suggested
    const suggested1 = suggestSellerEpicAccount(s, { customerRegion: null }, now);
    expect(suggested1?.id).toBe(target.id);

    // Hide account
    target.isHidden = true;
    target.acceptNewOrders = false;

    // When hidden, it is NOT suggested to customers
    const suggested2 = suggestSellerEpicAccount(s, { customerRegion: null }, now);
    expect(suggested2?.id).not.toBe(target.id);

    // Unhide account
    target.isHidden = false;
    target.acceptNewOrders = true;
    const suggested3 = suggestSellerEpicAccount(s, { customerRegion: null }, now);
    expect(suggested3?.id).toBe(target.id);
  });
});

