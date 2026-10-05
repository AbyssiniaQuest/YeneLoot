import { randomUUID } from "node:crypto";
import { z } from "zod";
import { assertOrigin, requireAdmin } from "@/server/auth";
import { mutateState, readOperationalState } from "@/server/repository";
import {
  DEFAULT_LAUNCHER_AUTH,
  exchangeAuthCodeForDeviceAuth,
  fetchEpicAccountDisplayName,
} from "@/server/epic/auth-client";
import { syncAccountAllMetrics } from "@/server/epic/client";
import { apiError, readJson } from "@/server/http";
import type { SellerAccount } from "@/lib/types";
import { redactSellerAccount } from "@/lib/epic-accounts";
import {
  encryptCredential,
  isEncryptedCredential,
  sealAccountCredentials,
  sealedSellerNotes,
} from "@/server/epic/credential-vault";

const loginSchema = z.union([
  z
    .object({
      mode: z.literal("code"),
      code: z.string().min(5).max(500),
    })
    .strict(),
  z
    .object({
      mode: z.literal("credentials"),
      accountId: z.string().min(5).max(100),
      deviceId: z.string().min(5).max(100),
      secret: z.string().min(5).max(200),
      displayName: z.string().max(100).optional(),
    })
    .strict(),
  z
    .object({
      mode: z.literal("manual"),
      displayName: z.string().min(3).max(50),
    })
    .strict(),
]);

export async function POST(request: Request) {
  try {
    assertOrigin(request);
    // Adding or re-logging a bot changes who customers send gifts to and
    // stores account credentials: super admins only.
    const admin = await requireAdmin("bots");
    const input = loginSchema.parse(await readJson(request));

    let accountId: string | null = null;
    let deviceId: string | null = null;
    let secret: string | null = null;
    let displayName = "";
    let launcherAuth =
      process.env.EPIC_LAUNCHER_AUTH_BASIC || DEFAULT_LAUNCHER_AUTH;

    if (input.mode === "code") {
      const auth = await exchangeAuthCodeForDeviceAuth(input.code);
      accountId = auth.accountId;
      deviceId = auth.deviceId;
      secret = auth.secret;
      displayName = auth.displayName;
      if (auth.launcherAuth) {
        launcherAuth = auth.launcherAuth;
      }
    } else if (input.mode === "credentials") {
      accountId = input.accountId.trim();
      deviceId = input.deviceId.trim();
      secret = input.secret.trim();
      if (isEncryptedCredential(deviceId) || isEncryptedCredential(secret))
        throw new Error("Enter the plain device id and secret from Epic");
      displayName = input.displayName?.trim() || "";
    } else {
      displayName = input.displayName.trim();
    }

    // Automatically resolve authoritative Epic displayName from Epic's account service
    if (accountId && (!displayName || displayName === accountId)) {
      try {
        displayName = await fetchEpicAccountDisplayName(accountId);
      } catch {}
    }

    if (!displayName) {
      displayName = accountId ? `Epic_${accountId.slice(0, 6)}` : "Epic account";
    }

    // From here on credentials only exist as ciphertext in state and notes.
    // Encrypt up front so a missing EPIC_CREDENTIAL_KEY fails before any write.
    const sealedDeviceId = deviceId ? encryptCredential(deviceId, "deviceId") : null;
    const sealedSecret = secret ? encryptCredential(secret, "secret") : null;
    // (A manual, credential-less entry has nothing to seal.)
    const sealedLauncherAuth =
      launcherAuth && deviceId && secret
        ? encryptCredential(launcherAuth, "launcherAuth")
        : null;

    // Save account to database (True multi-account: match strictly on unique epicAccountId)
    const saved = await mutateState((s) => {
      const now = new Date().toISOString();

      // Archived (soft-deleted) accounts are ignored so re-adding a removed
      // Epic account creates a fresh record instead of reviving old history.
      const liveAccounts = s.sellerAccounts.filter((a) => !a.isDeleted);
      const existing = accountId
        ? liveAccounts.find((a) => a.epicAccountId === accountId)
        : liveAccounts.find(
            (a) => a.displayName.toLowerCase() === displayName.toLowerCase(),
          );

      const hasPrimary = liveAccounts.some((a) => a.isPrimary && a.isEnabled);

      if (existing) {
        existing.displayName = displayName;
        existing.label = displayName;
        if (accountId) existing.epicAccountId = accountId;
        if (sealedDeviceId) existing.deviceId = sealedDeviceId;
        if (sealedSecret) existing.secret = sealedSecret;
        if (sealedLauncherAuth) existing.launcherAuth = sealedLauncherAuth;
        // Any legacy plaintext left on this row is re-sealed as well.
        sealAccountCredentials(existing);
        existing.isHidden = false;
        existing.isEnabled = true;
        existing.isActive = true;
        existing.status = "ACTIVE";
        existing.acceptNewOrders = true;
        existing.updatedAt = now;
        existing.lastCheckedAt = now;

        // Persist credentials in notes JSON so Supabase preserves them across reloads
        let meta: Record<string, unknown> = {};
        if (existing.notes) {
          try {
            meta = JSON.parse(existing.notes);
          } catch {}
        }
        meta.epicAccountId =
          accountId || existing.epicAccountId || existing.accountReference;
        for (const field of ["deviceId", "secret", "launcherAuth"] as const)
          if (existing[field] !== undefined) meta[field] = existing[field];
        meta.isHidden = false;
        meta.isDeleted = false;
        existing.notes = JSON.stringify(meta);

        s.auditLogs.push({
          id: randomUUID(),
          adminId: admin.id,
          action: "UPDATE",
          entityType: "sellerAccounts",
          entityId: existing.id,
          beforeJson: null,
          afterJson: {
            displayName,
            epicAccountId: accountId,
            connectedAt: now,
          },
          createdAt: now,
        });

        return existing;
      }

      // Add as a new, distinct account record. Credentials are ciphertext.
      const newAccount: SellerAccount = {
        id: randomUUID(),
        label: displayName,
        displayName,
        accountReference: accountId || null,
        region: "GLOBAL",
        notes: null,
        isEnabled: true,
        isActive: true,
        isPrimary: !hasPrimary, // First account becomes primary; subsequent accounts operate independently
        priority: 100,
        status: "ACTIVE",
        lastCheckedAt: now,
        acceptNewOrders: true,
        epicAccountId: accountId || null,
        deviceId: sealedDeviceId,
        secret: sealedSecret,
        launcherAuth: sealedLauncherAuth,
        createdAt: now,
        updatedAt: now,
      };
      newAccount.notes = sealedSellerNotes(newAccount, { friendsCount: 0 });

      s.sellerAccounts.push(newAccount);

      s.auditLogs.push({
        id: randomUUID(),
        adminId: admin.id,
        action: "CREATE",
        entityType: "sellerAccounts",
        entityId: newAccount.id,
        beforeJson: null,
        afterJson: {
          displayName,
          epicAccountId: accountId,
          connectedAt: now,
        },
        createdAt: now,
      });

      return newAccount;
    });

    // Automatically sync initial metrics for this specific account
    let finalAccount = saved;
    if (accountId && saved?.id) {
      try {
        await syncAccountAllMetrics(saved.id);
        const refreshedState = await readOperationalState();
        const found = refreshedState.sellerAccounts.find((a) => a.id === saved.id);
        if (found) {
          finalAccount = found;
        }
      } catch {}
    }

    return Response.json(
      {
        ok: true,
        // Never echo device credentials (or `notes`, which holds them).
        account: redactSellerAccount(finalAccount),
        message: `Epic account "${displayName}" successfully connected and activated!`,
      },
      { headers: { "Cache-Control": "no-store" } },
    );
  } catch (error) {
    return apiError(error);
  }
}
