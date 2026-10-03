import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { mutateState, readState } from "../src/server/repository";
import {
  removeEpicAccount,
  toggleAccountVisibility,
} from "../src/server/epic/client";
import { checkCustomerFriendship } from "../src/server/epic/friends-service";
import { isCustomerVisibleBot, sellerNotes } from "../src/lib/epic-accounts";
import { upgradePortalState } from "../src/lib/portal-defaults";
import type { SellerEpicAccount } from "../src/lib/epic-types";

const stamp = new Date().toISOString();
const bot = (over: Partial<SellerEpicAccount>): SellerEpicAccount =>
  ({
    id: "bot-x",
    displayName: "Bot X",
    label: "Bot X",
    accountReference: "acct-x",
    epicAccountId: "acct-x",
    deviceId: "dev-x",
    secret: "sec-x",
    region: "GLOBAL",
    notes: null,
    isEnabled: true,
    isActive: true,
    isPrimary: false,
    priority: 100,
    status: "ACTIVE",
    lastCheckedAt: null,
    acceptNewOrders: true,
    createdAt: stamp,
    updatedAt: stamp,
    ...over,
  }) as SellerEpicAccount;

describe("isCustomerVisibleBot", () => {
  it("requires enabled + ACTIVE + accepting orders and not hidden/deleted", () => {
    expect(isCustomerVisibleBot(bot({}))).toBe(true);
    expect(isCustomerVisibleBot(bot({ isEnabled: false }))).toBe(false);
    expect(isCustomerVisibleBot(bot({ status: "DISABLED" }))).toBe(false);
    expect(isCustomerVisibleBot(bot({ acceptNewOrders: false }))).toBe(false);
    expect(isCustomerVisibleBot(bot({ isHidden: true }))).toBe(false);
    expect(isCustomerVisibleBot(bot({ isDeleted: true }))).toBe(false);
  });
});

describe("notes persistence", () => {
  it("hydrates isDeleted/isHidden from the notes JSON", () => {
    const a = bot({ notes: sellerNotes({ isHidden: true, isDeleted: true }) });
    const s = upgradePortalState({
      sellerAccounts: [a],
      settings: {},
    } as never);
    expect(s.sellerAccounts[0].isDeleted).toBe(true);
    expect(s.sellerAccounts[0].isHidden).toBe(true);
  });
});

describe("admin account operations", () => {
  const ids = ["ops-a", "ops-b"];
  beforeEach(async () => {
    await mutateState((s) => {
      s.sellerAccounts = s.sellerAccounts.filter((a) => !ids.includes(a.id));
      for (const a of s.sellerAccounts) a.isPrimary = false;
      s.sellerAccounts.push(
        bot({
          id: "ops-a",
          displayName: "Ops A",
          accountReference: "ops-a-ref",
          epicAccountId: "ops-a-ref",
          isPrimary: true,
        }),
        bot({
          id: "ops-b",
          displayName: "Ops B",
          accountReference: "ops-b-ref",
          epicAccountId: "ops-b-ref",
        }),
      );
    });
  });
  afterEach(() => vi.unstubAllGlobals());

  it("soft-deletes: keeps the row, clears credentials, hands primary over", async () => {
    await removeEpicAccount("ops-a", "tester");
    const s = await readState();
    const a = s.sellerAccounts.find((x) => x.id === "ops-a")!;
    const b = s.sellerAccounts.find((x) => x.id === "ops-b")!;
    expect(a).toBeTruthy();
    expect(a.isDeleted).toBe(true);
    expect(a.status).toBe("DISABLED");
    expect(a.isEnabled).toBe(false);
    expect(a.isActive).toBe(false);
    expect(a.acceptNewOrders).toBe(false);
    expect(a.isPrimary).toBe(false);
    expect(a.secret ?? null).toBeNull();
    expect(a.deviceId ?? null).toBeNull();
    expect(b).toBeTruthy();
    const primaries = s.sellerAccounts.filter(
      (x) => x.isPrimary && !x.isDeleted,
    );
    expect(primaries).toHaveLength(1);
    expect(s.auditLogs.some((l) => l.action === "REMOVE_EPIC_ACCOUNT")).toBe(
      true,
    );
    // Removing twice is a harmless no-op.
    await removeEpicAccount("ops-a", "tester");
  });

  it("hide/show flips every persisted flag at once", async () => {
    await toggleAccountVisibility("ops-b", true, "tester");
    let b = (await readState()).sellerAccounts.find((x) => x.id === "ops-b")!;
    expect(b.isHidden).toBe(true);
    expect(b.isEnabled).toBe(false);
    expect(b.acceptNewOrders).toBe(false);
    expect(b.status).toBe("DISABLED");
    expect(isCustomerVisibleBot(b)).toBe(false);

    await toggleAccountVisibility("ops-b", false, "tester");
    b = (await readState()).sellerAccounts.find((x) => x.id === "ops-b")!;
    expect(b.isHidden).toBe(false);
    expect(b.isEnabled).toBe(true);
    expect(b.acceptNewOrders).toBe(true);
    expect(b.status).toBe("ACTIVE");
    expect(isCustomerVisibleBot(b)).toBe(true);
  });

  it("customer check never reports hidden or archived bots", async () => {
    await toggleAccountVisibility("ops-b", true, "tester");
    await removeEpicAccount("ops-a", "tester");
    vi.stubGlobal(
      "fetch",
      vi.fn().mockResolvedValue(new Response("nope", { status: 500 })),
    );
    const result = await checkCustomerFriendship("SomePlayer");
    const reported = (result.bots ?? []).map((x) => x.botId);
    expect(reported).not.toContain("ops-a");
    expect(reported).not.toContain("ops-b");
  });
});
