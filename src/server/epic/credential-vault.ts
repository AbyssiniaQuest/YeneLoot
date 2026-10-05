import "server-only";
import {
  createCipheriv,
  createDecipheriv,
  createHash,
  randomBytes,
} from "node:crypto";
import { isDemo, mutateState, readOperationalState } from "@/server/repository";
import { sellerNotes } from "@/lib/epic-accounts";
import type { SellerEpicAccount } from "@/lib/epic-types";

/**
 * Envelope for Epic account credentials (device id, device secret, launcher auth).
 *
 *   enc:<keyId>:<iv>:<authTag>:<ciphertext>      (base64url parts, AES-256-GCM)
 *
 * - The key comes from EPIC_CREDENTIAL_KEY (32 bytes, base64 or hex) and has the
 *   id EPIC_CREDENTIAL_KEY_ID (default "v1"). Ciphertexts name the key that made
 *   them, so a key can be rotated: set the new key as EPIC_CREDENTIAL_KEY with a
 *   new id (for example "v2") and keep the previous one in
 *   EPIC_CREDENTIAL_KEY_V1 until `encryptStoredEpicCredentials()` has re-sealed
 *   everything (the scheduled worker does this automatically).
 * - The field name is authenticated data, so a ciphertext cannot be moved
 *   from `secret` into `deviceId`.
 * - Values without the `enc:` prefix are legacy plaintext. They are still
 *   readable (backward compatible) and are re-sealed by the backfill.
 * - Outside production without a configured key, a clearly marked DEV-ONLY
 *   fallback key (id `dev`) is used. It is never accepted in production.
 */

export type CredentialField = "deviceId" | "secret" | "launcherAuth";
export const CREDENTIAL_FIELDS: readonly CredentialField[] = [
  "deviceId",
  "secret",
  "launcherAuth",
];

const PREFIX = "enc:";
const DEV_KEY_ID = "dev";
// DEV-ONLY. Anyone can read this file, so ciphertexts made with this key are
// not confidential. It is refused whenever a real database is configured.
const DEV_ONLY_KEY = createHash("sha256")
  .update("yeneloot-DEV-ONLY-epic-credential-key-do-not-use-in-production")
  .digest();

export class EpicCredentialError extends Error {
  constructor(message: string) {
    super(message);
    this.name = "EpicCredentialError";
  }
}

export const isEncryptedCredential = (value: unknown): value is string =>
  typeof value === "string" && value.startsWith(PREFIX);

function parseKey(raw: string, name: string): Buffer {
  const text = raw.trim();
  const key = /^[0-9a-fA-F]{64}$/.test(text)
    ? Buffer.from(text, "hex")
    : Buffer.from(text, "base64");
  if (key.length !== 32)
    throw new EpicCredentialError(
      `${name} must encode exactly 32 bytes (base64 or 64 hex characters)`,
    );
  return key;
}

function currentKeyId() {
  const id = (process.env.EPIC_CREDENTIAL_KEY_ID || "v1").trim();
  if (!/^[A-Za-z0-9_-]{1,16}$/.test(id) || id === DEV_KEY_ID)
    throw new EpicCredentialError(
      "EPIC_CREDENTIAL_KEY_ID must be 1-16 letters, digits, _ or - (and not 'dev')",
    );
  return id;
}

function currentKey(): { id: string; key: Buffer } {
  const configured = process.env.EPIC_CREDENTIAL_KEY?.trim();
  if (configured)
    return {
      id: currentKeyId(),
      key: parseKey(configured, "EPIC_CREDENTIAL_KEY"),
    };
  if (isDemo()) return { id: DEV_KEY_ID, key: DEV_ONLY_KEY };
  throw new EpicCredentialError(
    "EPIC_CREDENTIAL_KEY is not configured. Set it (32 random bytes, base64) before saving or using Epic account credentials.",
  );
}

function keyFor(id: string): Buffer {
  if (id === DEV_KEY_ID) {
    if (!isDemo())
      throw new EpicCredentialError(
        "Development-only credential encryption is not accepted with a real database",
      );
    return DEV_ONLY_KEY;
  }
  const configured = process.env.EPIC_CREDENTIAL_KEY?.trim();
  if (configured && id === currentKeyId())
    return parseKey(configured, "EPIC_CREDENTIAL_KEY");
  const legacyName = `EPIC_CREDENTIAL_KEY_${id.toUpperCase().replace(/-/g, "_")}`;
  const old = process.env[legacyName]?.trim();
  if (old) return parseKey(old, legacyName);
  throw new EpicCredentialError(
    `Epic credentials were encrypted with key "${id}", which is not configured`,
  );
}

const aad = (field: CredentialField) => Buffer.from(`epic-credential:${field}`);
const b64 = (buf: Buffer) => buf.toString("base64url");

/** Encrypts a plaintext credential. Always produces a fresh IV. */
export function encryptCredential(
  plaintext: string,
  field: CredentialField,
): string {
  const { id, key } = currentKey();
  const iv = randomBytes(12);
  const cipher = createCipheriv("aes-256-gcm", key, iv);
  cipher.setAAD(aad(field));
  const data = Buffer.concat([cipher.update(plaintext, "utf8"), cipher.final()]);
  return `${PREFIX}${id}:${b64(iv)}:${b64(cipher.getAuthTag())}:${b64(data)}`;
}

/**
 * Returns the plaintext of a stored credential. Legacy plaintext (no `enc:`
 * prefix) is returned unchanged. Throws EpicCredentialError for a tampered
 * value or a missing/wrong key.
 */
export function decryptCredential(
  value: string,
  field: CredentialField,
): string {
  if (!isEncryptedCredential(value)) return value;
  const parts = value.slice(PREFIX.length).split(":");
  if (parts.length !== 4)
    throw new EpicCredentialError("Stored Epic credential is malformed");
  const [id, iv, tag, data] = parts;
  try {
    const decipher = createDecipheriv(
      "aes-256-gcm",
      keyFor(id),
      Buffer.from(iv, "base64url"),
    );
    decipher.setAAD(aad(field));
    decipher.setAuthTag(Buffer.from(tag, "base64url"));
    return Buffer.concat([
      decipher.update(Buffer.from(data, "base64url")),
      decipher.final(),
    ]).toString("utf8");
  } catch (error) {
    if (error instanceof EpicCredentialError) throw error;
    throw new EpicCredentialError(
      "Stored Epic credential could not be decrypted (tampered or wrong key)",
    );
  }
}

let warned = new Set<string>();
/** Like decryptCredential but returns null (and logs once) instead of throwing. */
export function openCredential(
  value: string | null | undefined,
  field: CredentialField,
): string | null {
  if (!value) return null;
  try {
    return decryptCredential(value, field);
  } catch (error) {
    const message = error instanceof Error ? error.message : "unknown error";
    if (!warned.has(message)) {
      warned.add(message);
      console.error(`Epic credential unavailable (${field}): ${message}`);
    }
    return null;
  }
}
export function resetCredentialWarnings() {
  warned = new Set();
}

/**
 * Makes a stored value ciphertext. Already-sealed values are kept as they are
 * (cheap and stable, so unchanged rows never produce database writes) unless
 * `rotate` is set and the value was made with a key other than the current one.
 */
export function sealCredential(
  value: string | null | undefined,
  field: CredentialField,
  options: { rotate?: boolean } = {},
): string | null {
  if (value === null || value === undefined || value === "") return null;
  if (isEncryptedCredential(value)) {
    if (!options.rotate) return value;
    const { id } = currentKey();
    if (value.startsWith(`${PREFIX}${id}:`)) return value;
    return encryptCredential(decryptCredential(value, field), field);
  }
  return encryptCredential(value, field);
}

/**
 * Seals the three credential fields of a seller account in place.
 * Returns true when something changed.
 */
export function sealAccountCredentials(
  account: Partial<SellerEpicAccount>,
  options: { rotate?: boolean } = {},
): boolean {
  let changed = false;
  for (const field of CREDENTIAL_FIELDS) {
    const before = account[field];
    if (before === undefined) continue;
    const after = sealCredential(before, field, options);
    if (after !== (before ?? null)) {
      account[field] = after;
      changed = true;
    }
  }
  return changed;
}

/**
 * The JSON for `notes`, with credentials sealed first so plaintext is never
 * persisted again. Use this instead of sellerNotes() wherever an account is
 * written.
 */
export function sealedSellerNotes(
  account: Partial<SellerEpicAccount>,
  extra: Record<string, unknown> = {},
) {
  sealAccountCredentials(account);
  return sellerNotes(account, extra);
}

/** Plaintext credentials for one account, or null when unusable. */
export function openAccountCredentials(account: {
  deviceId?: string | null;
  secret?: string | null;
  launcherAuth?: string | null;
}): { deviceId: string; secret: string; launcherAuth: string | null } | null {
  const deviceId = openCredential(account.deviceId, "deviceId");
  const secret = openCredential(account.secret, "secret");
  if (!deviceId || !secret) return null;
  return {
    deviceId,
    secret,
    launcherAuth: openCredential(account.launcherAuth, "launcherAuth"),
  };
}

type StoredAccount = Partial<SellerEpicAccount> & { id: string };

function parseNotes(notes: string | null | undefined) {
  if (!notes) return null;
  try {
    const meta = JSON.parse(notes);
    return meta && typeof meta === "object" && !Array.isArray(meta)
      ? (meta as Record<string, unknown>)
      : null;
  } catch {
    return null;
  }
}

/** True when a stored value is plaintext, or sealed with a non-current key. */
function needsSealing(value: unknown): boolean {
  if (typeof value !== "string" || !value) return false;
  if (!isEncryptedCredential(value)) return true;
  try {
    return !value.startsWith(`${PREFIX}${currentKey().id}:`);
  } catch {
    return false; // no usable key: nothing we could re-seal anyway
  }
}

function accountNeedsSealing(account: StoredAccount) {
  if (CREDENTIAL_FIELDS.some((f) => needsSealing(account[f]))) return true;
  const meta = parseNotes(account.notes);
  return Boolean(meta && CREDENTIAL_FIELDS.some((f) => needsSealing(meta[f])));
}

/**
 * One-time (idempotent) migration: finds Epic account credentials still stored as
 * plaintext (in the credential fields or inside `notes`) and re-saves them as
 * ciphertext through the normal state helpers. Values sealed with a retired
 * key are re-sealed with the current one. A second run changes nothing.
 * Never throws: an account that cannot be sealed (for example no key
 * configured) is counted in `failed` and logged.
 */
export async function encryptStoredEpicCredentials(): Promise<{
  scanned: number;
  sealed: number;
  failed: number;
}> {
  const result = { scanned: 0, sealed: 0, failed: 0 };
  try {
    const current = await readOperationalState();
    result.scanned = current.sellerAccounts.length;
    // Cheap exit for the common case (the worker calls this every tick).
    if (!current.sellerAccounts.some((a) => accountNeedsSealing(a))) return result;
    await mutateState((state) => {
      for (const account of state.sellerAccounts as StoredAccount[]) {
        if (!accountNeedsSealing(account)) continue;
        try {
          const meta = parseNotes(account.notes);
          // Make sure every credential is on the account before sealing it.
          if (meta)
            for (const field of CREDENTIAL_FIELDS)
              if (!account[field] && typeof meta[field] === "string")
                account[field] = meta[field] as string;
          sealAccountCredentials(account, { rotate: true });
          if (meta) {
            for (const field of CREDENTIAL_FIELDS)
              if (field in meta || account[field]) meta[field] = account[field] ?? null;
            account.notes = JSON.stringify(meta);
          }
          result.sealed++;
        } catch (error) {
          result.failed++;
          console.error(
            `Could not encrypt Epic credentials for account ${account.id}:`,
            error instanceof Error ? error.message : "unknown error",
          );
        }
      }
    });
  } catch (error) {
    console.error(
      "Epic credential backfill failed:",
      error instanceof Error ? error.message : "unknown error",
    );
    result.failed++;
  }
  return result;
}
