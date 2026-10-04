import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { createSeed } from "../src/lib/seed";
import { sellerSchema } from "../src/lib/epic-validation";
import { hasPermission } from "../src/lib/permissions";
import type { State } from "../src/lib/types";
import { POST as loginRoute } from "../src/app/api/admin/epic-bot/login/route";
import { POST as deleteRoute } from "../src/app/api/admin/epic-bot/delete/route";
import { POST as disconnectRoute } from "../src/app/api/admin/epic-bot/disconnect/route";
import { POST as visibilityRoute } from "../src/app/api/admin/epic-bot/toggle-visibility/route";
import { POST as syncRoute } from "../src/app/api/admin/epic-bot/sync/route";
import { POST as vbucksRoute } from "../src/app/api/admin/epic-bot/vbucks/route";
import { POST as entitiesRoute } from "../src/app/api/admin/entities/route";

const routes = {
  login: loginRoute,
  delete: deleteRoute,
  disconnect: disconnectRoute,
  "toggle-visibility": visibilityRoute,
} as Record<string, (request: Request) => Promise<Response>>;

const holder = vi.hoisted(() => ({
  role: "SUPER_ADMIN" as string,
  state: null as unknown as State,
  calls: [] as string[],
}));

vi.mock("../src/server/auth", async () => {
  const { assertPermission } = await import("../src/lib/permissions");
  return {
    assertOrigin: () => undefined,
    requireAdmin: async (permission?: string) => {
      const admin = {
        id: holder.role === "SUPER_ADMIN" ? "dev-admin" : "other-admin",
        role: holder.role,
        displayName: "Test Admin",
        isActive: true,
      };
      if (permission) assertPermission(admin.role as never, permission as never);
      return admin;
    },
  };
});
vi.mock("../src/server/repository", () => ({
  isDemo: () => true,
  mutateState: async (fn: (s: State) => unknown) => fn(holder.state),
  readOperationalState: async () => holder.state,
}));
vi.mock("../src/server/epic/client", () => ({
  syncAccountAllMetrics: async () => {
    holder.calls.push("sync");
    return { ok: true };
  },
  removeEpicAccount: async () => {
    holder.calls.push("remove");
  },
  disconnectAccount: async () => {
    holder.calls.push("disconnect");
  },
  toggleAccountVisibility: async (id: string, isHidden: boolean) => {
    holder.calls.push("visibility");
    return {
      id,
      displayName: "Bot",
      isHidden,
      isEnabled: true,
      isActive: true,
      isPrimary: false,
      status: "ACTIVE",
      acceptNewOrders: true,
    };
  },
  syncAndPersistVbucks: async () => ({
    vbucks: 1,
    breakdown: {},
    accountId: "a",
    syncedAt: new Date().toISOString(),
  }),
}));
vi.mock("../src/server/epic/auth-client", async (importOriginal) => ({
  ...(await importOriginal<typeof import("../src/server/epic/auth-client")>()),
  exchangeAuthCodeForDeviceAuth: async () => {
    holder.calls.push("exchange");
    return {
      accountId: "epic-new-account",
      displayName: "Fresh Bot",
      deviceId: "RAW-DEVICE-ID-0001",
      secret: "RAW-DEVICE-SECRET-0001",
      launcherAuth: "Basic RAW-LAUNCHER-0001",
    };
  },
  fetchEpicAccountDisplayName: async (id: string) => id,
}));

const post = (url: string, body: unknown) =>
  new Request(`http://localhost:3000${url}`, {
    method: "POST",
    headers: { "content-type": "application/json", origin: "http://localhost:3000" },
    body: JSON.stringify(body),
  });

beforeEach(() => {
  holder.role = "SUPER_ADMIN";
  holder.calls = [];
  holder.state = createSeed();
  vi.stubEnv("EPIC_CREDENTIAL_KEY", Buffer.alloc(32, 5).toString("base64"));
});
afterEach(() => vi.unstubAllEnvs());

describe("`bots` permission", () => {
  it("is granted to SUPER_ADMIN only", () => {
    expect(hasPermission("SUPER_ADMIN", "bots")).toBe(true);
    for (const role of [
      "ADMIN",
      "CATALOG_MANAGER",
      "ORDER_MANAGER",
      "CONTENT_MANAGER",
    ] as const)
      expect(hasPermission(role, "bots")).toBe(false);
    // Viewing the page and read-only sync stay with `fortnite`.
    expect(hasPermission("ADMIN", "fortnite")).toBe(true);
    expect(hasPermission("CATALOG_MANAGER", "fortnite")).toBe(true);
  });

  const mutations: Array<[string, string, unknown]> = [
    ["login", "code", { mode: "code", code: "0123456789abcdef0123456789abcdef" }],
    ["login", "manual", { mode: "manual", displayName: "Manual Bot" }],
    [
      "login",
      "credentials",
      {
        mode: "credentials",
        accountId: "acct-12345",
        deviceId: "device-12345",
        secret: "secret-12345",
      },
    ],
    ["delete", "delete", { sellerAccountId: "seller-1" }],
    ["disconnect", "disconnect", { sellerAccountId: "seller-1" }],
    [
      "toggle-visibility",
      "visibility",
      { sellerAccountId: "seller-1", isHidden: true },
    ],
  ];
  it.each(mutations)(
    "%s (%s) is refused for ADMIN and allowed for SUPER_ADMIN",
    async (route, _label, body) => {
      const POST = routes[route];
      holder.role = "ADMIN";
      const denied = await POST(post(`/api/admin/epic-bot/${route}`, body));
      expect(denied.status).toBe(403);
      expect(holder.calls).toEqual([]);
      expect(holder.state.sellerAccounts.some((a) => a.displayName === "Manual Bot")).toBe(
        false,
      );
      holder.role = "SUPER_ADMIN";
      const allowed = await POST(post(`/api/admin/epic-bot/${route}`, body));
      expect(allowed.status).toBe(200);
    },
  );

  it("read-only sync routes stay available to ADMIN", async () => {
    holder.role = "ADMIN";
    const sync = syncRoute,
      vbucks = vbucksRoute;
    expect(
      (await sync(post("/api/admin/epic-bot/sync", { sellerAccountId: "seller-1" })))
        .status,
    ).toBe(200);
    expect((await vbucks(post("/api/admin/epic-bot/vbucks", {}))).status).toBe(200);
  });
});

describe("epic-bot login stores ciphertext and never returns credentials", () => {
  it("encrypts state and notes, and the response carries only hasCredentials", async () => {
    const POST = loginRoute;
    const response = await POST(
      post("/api/admin/epic-bot/login", {
        mode: "code",
        code: "0123456789abcdef0123456789abcdef",
      }),
    );
    expect(response.status).toBe(200);
    const text = await response.text();
    for (const raw of [
      "RAW-DEVICE-ID-0001",
      "RAW-DEVICE-SECRET-0001",
      "RAW-LAUNCHER-0001",
    ])
      expect(text).not.toContain(raw);
    const body = JSON.parse(text);
    expect(body.account.hasCredentials).toBe(true);
    for (const key of ["deviceId", "secret", "launcherAuth", "notes"])
      expect(body.account[key] ?? null).toBeNull();

    const stored = holder.state.sellerAccounts.find(
      (a) => a.epicAccountId === "epic-new-account",
    )!;
    const persisted = JSON.stringify(stored);
    for (const raw of [
      "RAW-DEVICE-ID-0001",
      "RAW-DEVICE-SECRET-0001",
      "RAW-LAUNCHER-0001",
    ])
      expect(persisted).not.toContain(raw);
    expect(stored.secret!.startsWith("enc:v1:")).toBe(true);
    expect(JSON.parse(stored.notes!).deviceId.startsWith("enc:v1:")).toBe(true);

    // Re-logging the same bot keeps everything sealed too.
    await POST(
      post("/api/admin/epic-bot/login", {
        mode: "code",
        code: "0123456789abcdef0123456789abcdef",
      }),
    );
    expect(JSON.stringify(holder.state.sellerAccounts)).not.toContain(
      "RAW-DEVICE-SECRET-0001",
    );
    // The audit trail never holds credentials.
    expect(JSON.stringify(holder.state.auditLogs)).not.toContain("RAW-");
  });

  it("refuses to store credentials without a key outside demo mode semantics", async () => {
    vi.stubEnv("EPIC_CREDENTIAL_KEY", "c2hvcnQ=");
    const POST = loginRoute;
    const response = await POST(
      post("/api/admin/epic-bot/login", {
        mode: "code",
        code: "0123456789abcdef0123456789abcdef",
      }),
    );
    expect(response.status).toBe(400);
    expect(holder.state.sellerAccounts.some((a) => a.epicAccountId === "epic-new-account")).toBe(
      false,
    );
  });
});

describe("admin/entities", () => {
  const entities = async (body: unknown) => {
    return entitiesRoute(post("/api/admin/entities", body));
  };
  const method = () => ({ ...holder.state.paymentMethods[0] });

  describe("payment receivers", () => {
    it("lets ADMIN edit name, instructions, icon, order and enable/disable", async () => {
      holder.role = "ADMIN";
      const value = {
        ...method(),
        name: "Telebirr (renamed)",
        instructions: "New instructions",
        icon: "wallet",
        sortOrder: 5,
        isEnabled: false,
      };
      const response = await entities({
        collection: "paymentMethods",
        action: "save",
        value,
      });
      expect(response.status).toBe(200);
      const saved = holder.state.paymentMethods.find((m) => m.id === value.id)!;
      expect(saved.name).toBe("Telebirr (renamed)");
      expect(saved.isEnabled).toBe(false);
      // No receiver change: no alert.
      expect(
        holder.state.auditLogs.some((l) => l.action === "PAYMENT_RECEIVER_CHANGED"),
      ).toBe(false);
    });

    it.each([
      ["accountIdentifier", "0911000000"],
      ["accountName", "Someone Else"],
      ["verificationBank", "cbe"],
      ["verificationProvider", "VERIFY_ET"],
    ])("refuses ADMIN changing %s", async (field, newValue) => {
      holder.role = "ADMIN";
      const before = JSON.stringify(holder.state.paymentMethods[0]);
      const value: Record<string, unknown> = { ...method(), [field]: newValue };
      if (field === "verificationProvider") {
        value.referenceNamespace = "NS";
        value.verificationReceiverIdentifier = "recv";
        value.verificationBank = "cbe";
      }
      const response = await entities({
        collection: "paymentMethods",
        action: "save",
        value,
      });
      expect(response.status).toBe(403);
      expect(JSON.stringify(holder.state.paymentMethods[0])).toBe(before);
    });

    it("refuses ADMIN changing the automatic-verification receiver or namespace", async () => {
      Object.assign(holder.state.paymentMethods[0], {
        verificationProvider: "VERIFY_ET",
        verificationBank: "cbe",
        verificationReceiverIdentifier: "real-wallet",
        referenceNamespace: "REAL_NS",
      });
      holder.role = "ADMIN";
      for (const patch of [
        { verificationReceiverIdentifier: "attacker-wallet" },
        { referenceNamespace: "OTHER_NS" },
        { verificationBank: "boa" },
      ]) {
        const before = JSON.stringify(holder.state.paymentMethods[0]);
        const response = await entities({
          collection: "paymentMethods",
          action: "save",
          value: { ...method(), ...patch },
        });
        expect(await response.clone().text()).toContain("Forbidden");
        expect(response.status).toBe(403);
        expect(JSON.stringify(holder.state.paymentMethods[0])).toBe(before);
      }
      // ...but a rename of the same method is fine.
      expect(
        (
          await entities({
            collection: "paymentMethods",
            action: "save",
            value: { ...method(), name: "Verify.ET Telebirr" },
          })
        ).status,
      ).toBe(200);
    });

    it("lets ADMIN save a legacy manual method that has no verification fields", async () => {
      // The seed method has none of the verification fields set; the save
      // path fills defaults, which must not count as a receiver change.
      holder.role = "ADMIN";
      const response = await entities({
        collection: "paymentMethods",
        action: "save",
        value: { ...method(), sortOrder: 9 },
      });
      expect(response.status).toBe(200);
    });

    it("refuses ADMIN creating a payment method", async () => {
      holder.role = "ADMIN";
      const response = await entities({
        collection: "paymentMethods",
        action: "save",
        value: { ...method(), id: "payment-new", name: "New one" },
      });
      expect(response.status).toBe(403);
      expect(holder.state.paymentMethods.some((m) => m.id === "payment-new")).toBe(false);
    });

    it("lets SUPER_ADMIN change a receiver and alerts every active super admin", async () => {
      holder.state.staff.push(
        {
          ...holder.state.staff[0],
          id: "super-2",
          email: "second@example.test",
          role: "SUPER_ADMIN",
          isActive: true,
        },
        {
          ...holder.state.staff[0],
          id: "super-inactive",
          email: "gone@example.test",
          role: "SUPER_ADMIN",
          isActive: false,
        },
        {
          ...holder.state.staff[0],
          id: "plain-admin",
          email: "admin2@example.test",
          role: "ADMIN",
          isActive: true,
        },
      );
      const response = await entities({
        collection: "paymentMethods",
        action: "save",
        value: { ...method(), accountIdentifier: "0911223344" },
      });
      expect(response.status).toBe(200);
      expect(holder.state.paymentMethods[0].accountIdentifier).toBe("0911223344");
      const audit = holder.state.auditLogs.find(
        (l) => l.action === "PAYMENT_RECEIVER_CHANGED",
      )!;
      expect(audit.beforeJson).toMatchObject({ accountIdentifier: "Not configured" });
      expect(audit.afterJson).toMatchObject({ accountIdentifier: "0911223344" });
      const alerted = holder.state.notifications
        .filter((n) => n.type === "PAYMENT_RECEIVER_CHANGED")
        .map((n) => n.userId)
        .sort();
      expect(alerted).toEqual(["dev-admin", "super-2"]);
      expect(
        holder.state.notifications.every((n) => n.audience === "ADMIN"),
      ).toBe(true);
    });
  });

  describe("seller accounts", () => {
    const record = () => {
      const account = holder.state.sellerAccounts[0];
      return Object.fromEntries(
        Object.keys(sellerSchema.shape)
          .filter((k) => k in account)
          .map((k) => [k, (account as unknown as Record<string, unknown>)[k]]),
      );
    };

    it("requires the bots permission (ADMIN refused)", async () => {
      holder.role = "ADMIN";
      const response = await entities({
        collection: "sellerAccounts",
        action: "save",
        value: { ...record(), label: "Renamed" },
      });
      expect(response.status).toBe(403);
      holder.role = "SUPER_ADMIN";
      expect(
        (
          await entities({
            collection: "sellerAccounts",
            action: "save",
            value: { ...record(), label: "Renamed" },
          })
        ).status,
      ).toBe(200);
    });

    it("rejects credential fields outright", async () => {
      for (const field of ["deviceId", "secret", "launcherAuth"]) {
        const response = await entities({
          collection: "sellerAccounts",
          action: "save",
          value: { ...record(), [field]: "injected" },
        });
        expect(response.status).toBe(400);
      }
    });

    it("keeps stored credentials when an account is saved, and audits without them", async () => {
      const first = holder.state.sellerAccounts[0];
      first.deviceId = "STORED-DEVICE";
      first.secret = "STORED-SECRET";
      first.vbucksBalance = 9; // hydrated from notes in the real state
      first.notes = JSON.stringify({
        deviceId: "STORED-DEVICE",
        secret: "STORED-SECRET",
        vbucksBalance: 9,
      });
      const response = await entities({
        collection: "sellerAccounts",
        action: "save",
        // The admin page's copy has no credentials and no notes.
        value: { ...record(), notes: null, label: "Edited label", hasCredentials: true },
      });
      expect(response.status).toBe(200);
      const saved = holder.state.sellerAccounts.find((a) => a.id === first.id)!;
      expect(saved.label).toBe("Edited label");
      // Kept, and now sealed.
      expect(saved.secret!.startsWith("enc:")).toBe(true);
      expect(saved.deviceId!.startsWith("enc:")).toBe(true);
      expect(JSON.parse(saved.notes!).secret.startsWith("enc:")).toBe(true);
      expect(JSON.parse(saved.notes!).vbucksBalance).toBe(9);
      const audit = JSON.stringify(holder.state.auditLogs);
      expect(audit).not.toContain("STORED-SECRET");
      expect(audit).not.toContain("STORED-DEVICE");
      expect(audit).not.toContain("enc:");
    });

    it("never accepts credentials through a newly created account", async () => {
      const response = await entities({
        collection: "sellerAccounts",
        action: "save",
        value: { ...record(), id: "brand-new-seller", displayName: "NewSellerName" },
      });
      expect(response.status).toBe(200);
      const created = holder.state.sellerAccounts.find(
        (a) => a.id === "brand-new-seller",
      )!;
      expect(created.secret ?? null).toBeNull();
      expect(created.deviceId ?? null).toBeNull();
    });
  });
});
