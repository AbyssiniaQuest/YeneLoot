import { afterAll, afterEach, beforeAll, describe, expect, it, vi } from "vitest";
import { mkdtempSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import path from "node:path";

// An isolated local database so the backfill test never touches shared data.
const directory = mkdtempSync(path.join(tmpdir(), "yl-vault-"));
process.env.DATA_DIR = directory;
process.env.NEXT_PUBLIC_SUPABASE_URL = "";
process.env.SUPABASE_SERVICE_ROLE_KEY = "";

import {
  decryptCredential,
  encryptCredential,
  encryptStoredEpicCredentials,
  EpicCredentialError,
  isEncryptedCredential,
  openAccountCredentials,
  sealAccountCredentials,
  sealCredential,
  sealedSellerNotes,
} from "../src/server/epic/credential-vault";
import { getEpicBotCredentials } from "../src/server/epic/auth-client";
import {
  hasEpicCredentials,
  redactSellerAccount,
  redactStateForClient,
  sellerNotes,
} from "../src/lib/epic-accounts";
import { mutateState, readState } from "../src/server/repository";
import type { SellerEpicAccount } from "../src/lib/epic-types";

const KEY_A = Buffer.alloc(32, 7).toString("base64");
const KEY_B = Buffer.alloc(32, 9).toString("base64");
const stamp = new Date().toISOString();
const account = (over: Partial<SellerEpicAccount> = {}) =>
  ({
    id: "vault-bot",
    displayName: "Vault Bot",
    label: "Vault Bot",
    accountReference: "vault-acct",
    epicAccountId: "vault-acct",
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

afterEach(() => vi.unstubAllEnvs());
afterAll(() => rmSync(directory, { recursive: true, force: true }));
beforeAll(() => {
  // These tests are about the stored credentials, not the process env bot.
  for (const name of [
    "EPIC_BOT_ACCOUNT_ID",
    "EPIC_BOT_DEVICE_ID",
    "EPIC_BOT_SECRET",
  ])
    delete process.env[name];
});

describe("Epic credential vault", () => {
  it("round-trips with AES-256-GCM, a fresh IV and a key id prefix", () => {
    vi.stubEnv("EPIC_CREDENTIAL_KEY", KEY_A);
    const a = encryptCredential("device-secret-123", "secret"),
      b = encryptCredential("device-secret-123", "secret");
    expect(a).not.toBe(b);
    expect(a.startsWith("enc:v1:")).toBe(true);
    expect(a).not.toContain("device-secret-123");
    expect(isEncryptedCredential(a)).toBe(true);
    expect(decryptCredential(a, "secret")).toBe("device-secret-123");
    expect(decryptCredential(b, "secret")).toBe("device-secret-123");
  });

  it("accepts a 64-character hex key and rejects a key of the wrong size", () => {
    vi.stubEnv("EPIC_CREDENTIAL_KEY", "ab".repeat(32));
    const hex = encryptCredential("x", "deviceId");
    expect(decryptCredential(hex, "deviceId")).toBe("x");
    vi.stubEnv("EPIC_CREDENTIAL_KEY", "c2hvcnQ=");
    expect(() => encryptCredential("x", "deviceId")).toThrow(
      EpicCredentialError,
    );
  });

  it("still reads legacy plaintext values", () => {
    vi.stubEnv("EPIC_CREDENTIAL_KEY", KEY_A);
    expect(decryptCredential("legacy-device-id", "deviceId")).toBe(
      "legacy-device-id",
    );
    expect(isEncryptedCredential("legacy-device-id")).toBe(false);
    // Plaintext can be read even where no key is configured (production
    // before the key exists), but never written.
    vi.unstubAllEnvs();
    vi.stubEnv("NODE_ENV", "production");
    expect(decryptCredential("legacy-device-id", "deviceId")).toBe(
      "legacy-device-id",
    );
  });

  it("detects tampering, truncation and field swaps", () => {
    vi.stubEnv("EPIC_CREDENTIAL_KEY", KEY_A);
    const value = encryptCredential("secret-value", "secret");
    const parts = value.split(":");
    const flipped = [...parts];
    const data = Buffer.from(parts[4], "base64url");
    data[0] ^= 1;
    flipped[4] = data.toString("base64url");
    expect(() => decryptCredential(flipped.join(":"), "secret")).toThrow(
      EpicCredentialError,
    );
    const badTag = [...parts];
    badTag[3] = Buffer.alloc(16, 1).toString("base64url");
    expect(() => decryptCredential(badTag.join(":"), "secret")).toThrow(
      EpicCredentialError,
    );
    expect(() => decryptCredential(parts.slice(0, 4).join(":"), "secret")).toThrow(
      /malformed/,
    );
    // A ciphertext cannot be moved to another field.
    expect(() => decryptCredential(value, "deviceId")).toThrow(
      EpicCredentialError,
    );
    // The wrong key fails the same way.
    vi.stubEnv("EPIC_CREDENTIAL_KEY", KEY_B);
    expect(() => decryptCredential(value, "secret")).toThrow(
      EpicCredentialError,
    );
  });

  it("uses a marked dev-only key outside production and fails closed in production", () => {
    const dev = encryptCredential("dev-secret", "secret");
    expect(dev.startsWith("enc:dev:")).toBe(true);
    expect(decryptCredential(dev, "secret")).toBe("dev-secret");

    vi.stubEnv("NODE_ENV", "production");
    expect(() => encryptCredential("x", "secret")).toThrow(
      /EPIC_CREDENTIAL_KEY is not configured/,
    );
    // Dev-key ciphertexts are never accepted by a production process.
    expect(() => decryptCredential(dev, "secret")).toThrow(EpicCredentialError);
    // With a real key production works, and still refuses the dev key.
    vi.stubEnv("EPIC_CREDENTIAL_KEY", KEY_A);
    expect(
      decryptCredential(encryptCredential("p", "secret"), "secret"),
    ).toBe("p");
    expect(() => decryptCredential(dev, "secret")).toThrow(EpicCredentialError);
  });

  it("supports key rotation through key ids", () => {
    vi.stubEnv("EPIC_CREDENTIAL_KEY", KEY_A);
    const old = encryptCredential("rotating", "secret");
    expect(old.startsWith("enc:v1:")).toBe(true);
    // New primary key v2; the retired v1 key stays available to read.
    vi.stubEnv("EPIC_CREDENTIAL_KEY", KEY_B);
    vi.stubEnv("EPIC_CREDENTIAL_KEY_ID", "v2");
    vi.stubEnv("EPIC_CREDENTIAL_KEY_V1", KEY_A);
    expect(decryptCredential(old, "secret")).toBe("rotating");
    // Sealing keeps old ciphertext unless asked to rotate.
    expect(sealCredential(old, "secret")).toBe(old);
    const rotated = sealCredential(old, "secret", { rotate: true })!;
    expect(rotated.startsWith("enc:v2:")).toBe(true);
    expect(decryptCredential(rotated, "secret")).toBe("rotating");
    // Without the retired key the old value cannot be read.
    vi.stubEnv("EPIC_CREDENTIAL_KEY_V1", "");
    expect(() => decryptCredential(old, "secret")).toThrow(/not configured/);
  });

  it("never writes plaintext into notes", () => {
    vi.stubEnv("EPIC_CREDENTIAL_KEY", KEY_A);
    expect(() =>
      sellerNotes({ deviceId: "plain-device", secret: "plain-secret" }),
    ).toThrow(/plaintext/);
    const acc = account({
      deviceId: "plain-device",
      secret: "plain-secret",
      launcherAuth: "Basic abc",
    });
    const notes = sealedSellerNotes(acc);
    expect(notes).not.toContain("plain-device");
    expect(notes).not.toContain("plain-secret");
    expect(notes).not.toContain("Basic abc");
    // The account object itself was sealed in place too.
    expect(acc.secret!.startsWith("enc:")).toBe(true);
    const meta = JSON.parse(notes);
    expect(decryptCredential(meta.secret, "secret")).toBe("plain-secret");
    // A second sync does not re-encrypt (stable ciphertext, no churn).
    const again = sealedSellerNotes(acc);
    expect(JSON.parse(again).secret).toBe(meta.secret);
  });

  it("opens stored credentials for use, skipping unusable ones", () => {
    vi.stubEnv("EPIC_CREDENTIAL_KEY", KEY_A);
    const sealed = account({
      deviceId: encryptCredential("dev-1", "deviceId"),
      secret: encryptCredential("sec-1", "secret"),
    });
    expect(openAccountCredentials(sealed)).toEqual({
      deviceId: "dev-1",
      secret: "sec-1",
      launcherAuth: null,
    });
    expect(
      openAccountCredentials({ deviceId: "legacy-d", secret: "legacy-s" }),
    ).toMatchObject({ deviceId: "legacy-d", secret: "legacy-s" });
    expect(openAccountCredentials({ deviceId: null, secret: "x" })).toBeNull();
    vi.stubEnv("EPIC_CREDENTIAL_KEY", KEY_B);
    expect(openAccountCredentials(sealed)).toBeNull();
  });

  it("getEpicBotCredentials decrypts stored values (and still reads legacy plaintext)", () => {
    vi.stubEnv("EPIC_CREDENTIAL_KEY", KEY_A);
    const sealed = account({
      id: "s",
      deviceId: encryptCredential("dev-sealed", "deviceId"),
      secret: encryptCredential("sec-sealed", "secret"),
      launcherAuth: encryptCredential("Basic sealed", "launcherAuth"),
      isPrimary: true,
    });
    const creds = getEpicBotCredentials({ sellerAccounts: [sealed] });
    expect(creds).toMatchObject({
      isConfigured: true,
      accountId: "vault-acct",
      deviceId: "dev-sealed",
      secret: "sec-sealed",
      launcherAuth: "Basic sealed",
    });
    const legacy = account({
      id: "l",
      deviceId: "dev-legacy",
      secret: "sec-legacy",
      isPrimary: true,
    });
    expect(
      getEpicBotCredentials({ sellerAccounts: [legacy] }),
    ).toMatchObject({ deviceId: "dev-legacy", secret: "sec-legacy" });
    // Credentials hidden inside legacy notes JSON are found too.
    const fromNotes = account({
      id: "n",
      notes: JSON.stringify({ deviceId: "dev-notes", secret: "sec-notes" }),
      isPrimary: true,
    });
    expect(
      getEpicBotCredentials({ sellerAccounts: [fromNotes] }),
    ).toMatchObject({ deviceId: "dev-notes", secret: "sec-notes" });
    // An undecryptable bot is skipped rather than half-used.
    vi.stubEnv("EPIC_CREDENTIAL_KEY", KEY_B);
    expect(
      getEpicBotCredentials({ sellerAccounts: [sealed] }).isConfigured,
    ).toBe(false);
  });
});

describe("credentials never reach the browser", () => {
  const secrets = ["SUPER-SECRET-VALUE", "DEVICE-ID-VALUE", "Basic LAUNCHER-VALUE"];
  const withSecrets = () =>
    account({
      deviceId: "DEVICE-ID-VALUE",
      secret: "SUPER-SECRET-VALUE",
      launcherAuth: "Basic LAUNCHER-VALUE",
      notes: JSON.stringify({
        deviceId: "DEVICE-ID-VALUE",
        secret: "SUPER-SECRET-VALUE",
        launcherAuth: "Basic LAUNCHER-VALUE",
        vbucksBalance: 100,
      }),
    });

  it("redacts a seller account and exposes only hasCredentials", () => {
    const original = withSecrets();
    const safe = redactSellerAccount(original);
    const text = JSON.stringify(safe);
    for (const value of secrets) expect(text).not.toContain(value);
    expect(safe).not.toHaveProperty("deviceId");
    expect(safe).not.toHaveProperty("secret");
    expect(safe).not.toHaveProperty("launcherAuth");
    expect(safe.notes).toBeNull();
    expect(safe.hasCredentials).toBe(true);
    expect(redactSellerAccount(account()).hasCredentials).toBe(false);
    // The input (the repository's shared state) is untouched.
    expect(original.secret).toBe("SUPER-SECRET-VALUE");
  });

  it("recognises credentials that only exist inside notes", () => {
    expect(
      hasEpicCredentials({
        deviceId: undefined,
        secret: undefined,
        notes: JSON.stringify({ deviceId: "d", secret: "s" }),
      }),
    ).toBe(true);
    expect(
      hasEpicCredentials({ deviceId: null, secret: null, notes: "free text" }),
    ).toBe(false);
  });

  it("serializes no credential in the props the admin page builds", () => {
    const state = {
      sellerAccounts: [withSecrets(), account({ id: "other" })],
      orders: [],
    };
    const props = redactStateForClient(state);
    const text = JSON.stringify(props);
    for (const value of secrets) expect(text).not.toContain(value);
    expect(props.sellerAccounts.map((a) => a.hasCredentials)).toEqual([
      true,
      false,
    ]);
    expect(state.sellerAccounts[0].secret).toBe("SUPER-SECRET-VALUE");
  });
});

describe("encryptStoredEpicCredentials backfill", () => {
  it("encrypts legacy plaintext in fields and notes, and is idempotent", async () => {
    vi.stubEnv("EPIC_CREDENTIAL_KEY", KEY_A);
    await mutateState((s) => {
      s.sellerAccounts = s.sellerAccounts.filter(
        (a) => !a.id.startsWith("backfill-"),
      );
      s.sellerAccounts.push(
        account({
          id: "backfill-1",
          displayName: "Backfill One",
          deviceId: "plain-device-1",
          secret: "plain-secret-1",
          launcherAuth: "Basic plain-1",
          notes: JSON.stringify({
            epicAccountId: "vault-acct",
            deviceId: "plain-device-1",
            secret: "plain-secret-1",
            launcherAuth: "Basic plain-1",
            vbucksBalance: 42,
          }),
        }),
        // Plaintext only inside notes (hosted layout).
        account({
          id: "backfill-2",
          displayName: "Backfill Two",
          accountReference: "vault-acct-2",
          epicAccountId: "vault-acct-2",
          notes: JSON.stringify({
            deviceId: "plain-device-2",
            secret: "plain-secret-2",
            vbucksBalance: 7,
          }),
        }),
        // Nothing to seal.
        account({ id: "backfill-3", displayName: "Backfill Three" }),
      );
    });

    const first = await encryptStoredEpicCredentials();
    expect(first.failed).toBe(0);
    expect(first.sealed).toBeGreaterThanOrEqual(2);

    const after = (await readState()).sellerAccounts.filter((a) =>
      a.id.startsWith("backfill-"),
    );
    const raw = JSON.stringify(after);
    for (const plain of [
      "plain-device-1",
      "plain-secret-1",
      "Basic plain-1",
      "plain-device-2",
      "plain-secret-2",
    ])
      expect(raw).not.toContain(plain);
    const one = after.find((a) => a.id === "backfill-1")!;
    expect(one.secret!.startsWith("enc:v1:")).toBe(true);
    expect(decryptCredential(one.secret!, "secret")).toBe("plain-secret-1");
    const meta = JSON.parse(one.notes!);
    expect(meta.vbucksBalance).toBe(42); // other metadata preserved
    expect(decryptCredential(meta.deviceId, "deviceId")).toBe(
      "plain-device-1",
    );
    const two = after.find((a) => a.id === "backfill-2")!;
    expect(
      decryptCredential(JSON.parse(two.notes!).secret, "secret"),
    ).toBe("plain-secret-2");

    // The credentials still work end to end.
    const creds = getEpicBotCredentials({
      sellerAccounts: after.filter((a) => a.id === "backfill-1"),
    });
    expect(creds).toMatchObject({
      deviceId: "plain-device-1",
      secret: "plain-secret-1",
      isConfigured: true,
    });

    // Second run: nothing left to do, nothing changes.
    const snapshot = JSON.stringify((await readState()).sellerAccounts);
    const second = await encryptStoredEpicCredentials();
    expect(second).toMatchObject({ sealed: 0, failed: 0 });
    expect(JSON.stringify((await readState()).sellerAccounts)).toBe(snapshot);
  });

  it("re-seals values made with a retired key and reports (not throws) when it cannot", async () => {
    vi.stubEnv("EPIC_CREDENTIAL_KEY", KEY_A);
    await mutateState((s) => {
      const acc = account({
        id: "backfill-rot",
        displayName: "Backfill Rot",
        deviceId: "rot-device",
        secret: "rot-secret",
      });
      acc.notes = sealedSellerNotes(acc);
      s.sellerAccounts.push(acc);
    });
    vi.stubEnv("EPIC_CREDENTIAL_KEY", KEY_B);
    vi.stubEnv("EPIC_CREDENTIAL_KEY_ID", "v2");
    vi.stubEnv("EPIC_CREDENTIAL_KEY_V1", KEY_A);
    expect((await encryptStoredEpicCredentials()).sealed).toBeGreaterThanOrEqual(1);
    const row = (await readState()).sellerAccounts.find(
      (a) => a.id === "backfill-rot",
    )!;
    expect(row.secret!.startsWith("enc:v2:")).toBe(true);
    expect(decryptCredential(row.secret!, "secret")).toBe("rot-secret");

    // An unusable key: reported per account, never thrown, nothing corrupted.
    await mutateState((s) => {
      s.sellerAccounts.push(
        account({
          id: "backfill-nokey",
          displayName: "Backfill NoKey",
          deviceId: "nokey-device",
          secret: "nokey-secret",
        }),
      );
    });
    vi.unstubAllEnvs();
    vi.stubEnv("EPIC_CREDENTIAL_KEY", "c2hvcnQ=");
    vi.spyOn(console, "error").mockImplementation(() => undefined);
    const result = await encryptStoredEpicCredentials();
    expect(result.failed).toBeGreaterThanOrEqual(1);
    vi.unstubAllEnvs();
    const kept = (await readState()).sellerAccounts.find(
      (a) => a.id === "backfill-nokey",
    )!;
    expect(kept.secret).toBe("nokey-secret");
  });
});

describe("sealAccountCredentials", () => {
  it("seals only credential fields that are present", () => {
    vi.stubEnv("EPIC_CREDENTIAL_KEY", KEY_A);
    const acc = account({ deviceId: "d", secret: null });
    expect(sealAccountCredentials(acc)).toBe(true);
    expect(acc.deviceId!.startsWith("enc:")).toBe(true);
    expect(acc.secret).toBeNull();
    expect(sealAccountCredentials(acc)).toBe(false);
  });
});
