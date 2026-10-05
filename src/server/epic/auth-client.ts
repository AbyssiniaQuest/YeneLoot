import "server-only";
import {
  openAccountCredentials,
  openCredential,
} from "./credential-vault";

export type EpicBotCredentials = {
  accountId: string;
  deviceId: string;
  secret: string;
  launcherAuth: string;
  botUsername?: string;
  isConfigured: boolean;
};

export const EPIC_AUTH_CLIENTS = {
  // fortniteAndroidGameClient - official Epic client with device_auth and full social permissions
  FORTNITE_ANDROID: {
    clientId: "3f69e56c7649492c8cc29f1af08a8a12",
    secret: "b51ee9cb12234f50a69efa67ef53812e",
    basic:
      "Basic M2Y2OWU1NmM3NjQ5NDkyYzhjYzI5ZjFhZjA4YThhMTI6YjUxZWU5Y2IxMjIzNGY1MGE2OWVmYTY3ZWY1MzgxMmU=",
  },
  // launcherAppClient2 - Epic Games Launcher web redirect client
  LAUNCHER: {
    clientId: "34a02cf8f4414e29b15921876da36f9a",
    secret: "daafbccc737745039dffe53d94fc76cf",
    basic:
      "Basic MzRhMDJjZjhmNDQxNGUyOWIxNTkyMTg3NmRhMzZmOWE6ZGFhZmJjY2M3Mzc3NDUwMzlkZmZlNTNkOTRmYzc2Y2Y=",
  },
  // fortnitePCGameClient
  FORTNITE_PC: {
    clientId: "ec684b8c687f479fadea3cb2ad83f5c6",
    secret: "e1f31c211f28413186262d37a13fc84d",
    basic:
      "Basic ZWM2ODRiOGM2ODdmNDc5ZmFkZWEzY2IyYWQ4M2Y1YzY6ZTFmMzFjMjExZjI4NDEzMTg2MjYyZDM3YTEzZmM4NGQ=",
  },
  // fortniteSwitchGameClient
  FORTNITE_SWITCH: {
    clientId: "5229dcd3ac3845208b496649092f251b",
    secret: "e3bd2d3e-bf8c-4857-9e7d-f3d947d220c7",
    basic:
      "Basic NTIyOWRjZDNhYzM4NDUyMDhiNDk2NjQ5MDkyZjI1MWI6ZTNiZDJkM2UtYmY4Yy00ODU3LTllN2QtZjNkOTQ3ZDIyMGM3",
  },
} as const;

// Default authorization header for device_auth is the Android client, which is officially permitted for device_auth grant type
export const DEFAULT_LAUNCHER_AUTH = EPIC_AUTH_CLIENTS.FORTNITE_ANDROID.basic;

const EPIC_OAUTH_TOKEN_URL =
  "https://account-public-service-prod.ol.epicgames.com/account/api/oauth/token";

export type CachedEpicToken = {
  accessToken: string;
  tokenType: string;
  expiresAt: number; // Unix timestamp in ms
  accountId: string;
  displayName?: string;
};

let inMemoryBotCredentials: EpicBotCredentials | null = null;

export function setInMemoryBotCredentials(creds: EpicBotCredentials | null) {
  inMemoryBotCredentials = creds;
}

export function getEpicBotCredentials(state?: {
  sellerAccounts?: Array<{
    isPrimary?: boolean;
    isEnabled?: boolean;
    isActive?: boolean;
    isDeleted?: boolean | null;
    epicAccountId?: string | null;
    accountReference?: string | null;
    deviceId?: string | null;
    secret?: string | null;
    displayName?: string;
    launcherAuth?: string | null;
    notes?: string | null;
  }>;
}): EpicBotCredentials {
  let accountId =
    process.env.EPIC_BOT_ACCOUNT_ID?.trim() ||
    inMemoryBotCredentials?.accountId ||
    "";
  let deviceId =
    process.env.EPIC_BOT_DEVICE_ID?.trim() ||
    inMemoryBotCredentials?.deviceId ||
    "";
  let secret =
    process.env.EPIC_BOT_SECRET?.trim() ||
    inMemoryBotCredentials?.secret ||
    "";
  let botUsername =
    process.env.EPIC_BOT_USERNAME?.trim() ||
    inMemoryBotCredentials?.botUsername ||
    undefined;

  let savedLauncherAuth = inMemoryBotCredentials?.launcherAuth;

  // If not configured in process.env, check seller accounts in database state
  if (!accountId || !deviceId || !secret) {
    if (state?.sellerAccounts && state.sellerAccounts.length > 0) {
      for (const a of state.sellerAccounts) {
        if (a.isDeleted) continue;
        if ((!a.deviceId || !a.secret) && a.notes) {
          try {
            const meta = JSON.parse(a.notes);
            if (meta?.deviceId && meta?.secret) {
              a.deviceId ??= meta.deviceId;
              a.secret ??= meta.secret;
              a.epicAccountId ??= meta.epicAccountId;
              a.launcherAuth ??= meta.launcherAuth;
            }
          } catch {}
        }
      }

      const usable = state.sellerAccounts.filter((a) => !a.isDeleted);
      const ready = (a: (typeof usable)[number]) =>
        Boolean((a.epicAccountId || a.accountReference) && a.deviceId && a.secret);
      // Stored credentials are ciphertext (or legacy plaintext before the
      // backfill ran); they are decrypted here and nowhere else. A bot whose
      // credentials cannot be decrypted is skipped, not used half-configured.
      const ordered = [
        ...usable.filter((a) => a.isPrimary && a.isEnabled && ready(a)),
        ...usable.filter((a) => a.isEnabled && ready(a)),
        ...usable.filter((a) => ready(a)),
      ];
      for (const candidate of ordered) {
        const opened = openAccountCredentials(candidate);
        if (!opened) continue;
        accountId = candidate.epicAccountId || candidate.accountReference || "";
        deviceId = opened.deviceId;
        secret = opened.secret;
        botUsername = candidate.displayName;
        if (opened.launcherAuth) savedLauncherAuth = opened.launcherAuth;
        break;
      }
    }
  }

  const launcherAuth =
    process.env.EPIC_LAUNCHER_AUTH_BASIC?.trim() ||
    savedLauncherAuth ||
    DEFAULT_LAUNCHER_AUTH;

  const isConfigured = Boolean(accountId && deviceId && secret);

  return {
    accountId,
    deviceId,
    secret,
    launcherAuth,
    botUsername,
    isConfigured,
  };
}

export async function getResolvedEpicBotCredentials(
  targetAccountIdentifier?: string,
): Promise<EpicBotCredentials> {
  try {
    const { readOperationalState } = await import("@/server/repository");
    const state = await readOperationalState();

    if (targetAccountIdentifier) {
      const target = state.sellerAccounts.find(
        (a) =>
          !a.isDeleted &&
          (a.id === targetAccountIdentifier ||
          a.epicAccountId === targetAccountIdentifier ||
          a.accountReference === targetAccountIdentifier ||
          a.displayName?.toLowerCase() ===
            targetAccountIdentifier.toLowerCase()),
      );
      if (target && (!target.deviceId || !target.secret) && target.notes) {
        try {
          const meta = JSON.parse(target.notes);
          if (meta?.deviceId && meta?.secret) {
            target.deviceId ??= meta.deviceId;
            target.secret ??= meta.secret;
            target.epicAccountId ??= meta.epicAccountId;
            target.launcherAuth ??= meta.launcherAuth;
          }
        } catch {}
      }
      if (target) {
        const opened = openAccountCredentials(target);
        if ((target.epicAccountId || target.accountReference) && opened) {
          return {
            accountId: target.epicAccountId || target.accountReference || "",
            deviceId: opened.deviceId,
            secret: opened.secret,
            launcherAuth: opened.launcherAuth || DEFAULT_LAUNCHER_AUTH,
            botUsername: target.displayName,
            isConfigured: true,
          };
        }
        // Target account exists but does not have valid device credentials.
        // DO NOT fall back to another bot's credentials, as that causes 403 token permission mismatch!
        return {
          accountId: target.epicAccountId || target.accountReference || "",
          deviceId: "",
          secret: "",
          launcherAuth:
            openCredential(target.launcherAuth, "launcherAuth") ||
            DEFAULT_LAUNCHER_AUTH,
          botUsername: target.displayName,
          isConfigured: false,
        };
      }
    }

    const fromState = getEpicBotCredentials(state);
    if (fromState.isConfigured) return fromState;
  } catch {}

  return getEpicBotCredentials();
}

/**
 * Exchanges an Epic Games authorization code (or exchange code / redirect URL)
 * for permanent device_auth credentials (accountId, deviceId, secret).
 */
export async function exchangeAuthCodeForDeviceAuth(
  rawInput: string,
  preferredLauncherAuth = DEFAULT_LAUNCHER_AUTH,
): Promise<{
  accountId: string;
  displayName: string;
  deviceId: string;
  secret: string;
  launcherAuth: string;
}> {
  const trimmed = rawInput.trim();
  if (!trimmed) {
    throw new Error(
      "Please enter an Epic Games authorization code or redirect URL.",
    );
  }

  // Extract clean 32-character code if pasted as URL or JSON
  let cleanCode = trimmed;
  const match =
    trimmed.match(/[?&]code=([a-f0-9]{32})/i) ||
    trimmed.match(/"code"\s*:\s*"([a-f0-9]{32})"/i) ||
    trimmed.match(/"authorizationCode"\s*:\s*"([a-f0-9]{32})"/i) ||
    trimmed.match(/"exchangeCode"\s*:\s*"([a-f0-9]{32})"/i) ||
    trimmed.match(/\b([a-f0-9]{32})\b/i);

  if (match) {
    cleanCode = match[1];
  }

  // Clients to attempt exchange with in prioritized order
  const clientCandidates = [
    preferredLauncherAuth,
    EPIC_AUTH_CLIENTS.FORTNITE_ANDROID.basic,
    EPIC_AUTH_CLIENTS.LAUNCHER.basic,
    EPIC_AUTH_CLIENTS.FORTNITE_PC.basic,
    EPIC_AUTH_CLIENTS.FORTNITE_SWITCH.basic,
  ].filter((auth, index, self) => auth && self.indexOf(auth) === index);

  let tokenData: {
    access_token?: string;
    account_id?: string;
    displayName?: string;
    client_id?: string;
  } | null = null;
  let successfulClientAuth = "";
  let lastErrorMsg = "";

  // 1. Try authorization_code across candidate clients
  for (const clientAuth of clientCandidates) {
    try {
      const res = await fetch(EPIC_OAUTH_TOKEN_URL, {
        method: "POST",
        headers: {
          Authorization: clientAuth,
          "Content-Type": "application/x-www-form-urlencoded",
        },
        body: new URLSearchParams({
          grant_type: "authorization_code",
          code: cleanCode,
        }).toString(),
        cache: "no-store",
      });

      if (res.ok) {
        tokenData = await res.json();
        successfulClientAuth = clientAuth;
        break;
      } else {
        const errJson = await res.json().catch(() => ({}));
        if (errJson?.errorMessage) {
          lastErrorMsg = errJson.errorMessage;
        }
      }
    } catch (e) {
      if (e instanceof Error) lastErrorMsg = e.message;
    }
  }

  // 2. Try exchange_code grant type across candidate clients if not resolved
  if (!tokenData) {
    for (const clientAuth of clientCandidates) {
      try {
        const res = await fetch(EPIC_OAUTH_TOKEN_URL, {
          method: "POST",
          headers: {
            Authorization: clientAuth,
            "Content-Type": "application/x-www-form-urlencoded",
          },
          body: new URLSearchParams({
            grant_type: "exchange_code",
            exchange_code: cleanCode,
          }).toString(),
          cache: "no-store",
        });

        if (res.ok) {
          tokenData = await res.json();
          successfulClientAuth = clientAuth;
          break;
        } else {
          const errJson = await res.json().catch(() => ({}));
          if (errJson?.errorMessage) {
            lastErrorMsg = errJson.errorMessage;
          }
        }
      } catch (e) {
        if (e instanceof Error) lastErrorMsg = e.message;
      }
    }
  }

  if (!tokenData?.access_token || !tokenData?.account_id) {
    const errorDetails = lastErrorMsg
      ? `: ${lastErrorMsg}`
      : ". Epic authorization codes are single-use and expire within 5 minutes. Please generate a fresh code and try again.";
    throw new Error(`Epic Login failed${errorDetails}`);
  }

  const accountId = tokenData.account_id;
  let displayName =
    tokenData.displayName || `EpicUser_${accountId.slice(0, 6)}`;
  let deviceId = "";
  let secret = "";
  let resultingLauncherAuth = successfulClientAuth || DEFAULT_LAUNCHER_AUTH;

  const deviceAuthUrl = `https://account-public-service-prod.ol.epicgames.com/account/api/public/account/${encodeURIComponent(accountId)}/deviceAuth`;

  // 3. Attempt direct deviceAuth creation with the initial access token
  const directDeviceRes = await fetch(deviceAuthUrl, {
    method: "POST",
    headers: {
      Authorization: `Bearer ${tokenData.access_token}`,
      "Content-Type": "application/json",
    },
    body: JSON.stringify({}),
    cache: "no-store",
  });

  if (directDeviceRes.ok) {
    const d = await directDeviceRes.json();
    deviceId = d.deviceId;
    secret = d.secret;
  } else {
    // 4. Token lacks account:public:account:deviceAuths CREATE permission (e.g. Launcher client).
    // Bridge via exchange_code hop to the Fortnite Android client which has deviceAuths CREATE permissions.
    const exchangeRes = await fetch(
      "https://account-public-service-prod.ol.epicgames.com/account/api/oauth/exchange",
      {
        method: "GET",
        headers: {
          Authorization: `Bearer ${tokenData.access_token}`,
        },
        cache: "no-store",
      },
    );

    if (!exchangeRes.ok) {
      const errJson = await directDeviceRes.json().catch(() => ({}));
      throw new Error(
        `Failed to generate permanent device credentials: ${errJson?.errorMessage || `HTTP ${directDeviceRes.status}`}`,
      );
    }

    const exchangeData = await exchangeRes.json();
    const exchangeCode = exchangeData?.code;
    if (!exchangeCode) {
      throw new Error("Epic account service did not return an exchange code.");
    }

    // Exchange with Fortnite Android Game Client
    const androidTokenRes = await fetch(EPIC_OAUTH_TOKEN_URL, {
      method: "POST",
      headers: {
        Authorization: EPIC_AUTH_CLIENTS.FORTNITE_ANDROID.basic,
        "Content-Type": "application/x-www-form-urlencoded",
      },
      body: new URLSearchParams({
        grant_type: "exchange_code",
        exchange_code: exchangeCode,
      }).toString(),
      cache: "no-store",
    });

    if (!androidTokenRes.ok) {
      const errJson = await androidTokenRes.json().catch(() => ({}));
      throw new Error(
        `Failed to exchange token for Fortnite client: ${errJson?.errorMessage || `HTTP ${androidTokenRes.status}`}`,
      );
    }

    const androidTokenData = await androidTokenRes.json();
    if (androidTokenData.displayName) {
      displayName = androidTokenData.displayName;
    }
    resultingLauncherAuth = EPIC_AUTH_CLIENTS.FORTNITE_ANDROID.basic;

    // Create deviceAuth with the Android client access token
    const retryDeviceRes = await fetch(deviceAuthUrl, {
      method: "POST",
      headers: {
        Authorization: `Bearer ${androidTokenData.access_token}`,
        "Content-Type": "application/json",
      },
      body: JSON.stringify({}),
      cache: "no-store",
    });

    if (!retryDeviceRes.ok) {
      const errJson = await retryDeviceRes.json().catch(() => ({}));
      throw new Error(
        `Failed to generate permanent device credentials via Fortnite client: ${errJson?.errorMessage || `HTTP ${retryDeviceRes.status}`}`,
      );
    }

    const d = await retryDeviceRes.json();
    deviceId = d.deviceId;
    secret = d.secret;
  }

  if (!deviceId || !secret) {
    throw new Error("Epic Games did not return valid deviceId or secret.");
  }

  return {
    accountId,
    displayName,
    deviceId,
    secret,
    launcherAuth: resultingLauncherAuth,
  };
}

export class EpicAuthClient {
  private tokenCache = new Map<string, CachedEpicToken>();
  private pendingRefreshes = new Map<string, Promise<CachedEpicToken>>();
  private cachedToken: CachedEpicToken | null = null;
  private pendingRefresh: Promise<CachedEpicToken> | null = null;

  public isConfigured(): boolean {
    return getEpicBotCredentials().isConfigured;
  }

  public async isConfiguredAsync(
    targetAccountIdentifier?: string,
  ): Promise<boolean> {
    const creds = await getResolvedEpicBotCredentials(targetAccountIdentifier);
    return creds.isConfigured;
  }

  public getCachedToken(
    targetAccountIdentifier?: string,
  ): CachedEpicToken | null {
    if (targetAccountIdentifier) {
      const cached = this.tokenCache.get(targetAccountIdentifier);
      if (!cached) return null;
      const refreshThresholdMs = 15 * 60 * 1000;
      if (Date.now() >= cached.expiresAt - refreshThresholdMs) {
        return null;
      }
      return cached;
    }
    if (!this.cachedToken) return null;
    const refreshThresholdMs = 15 * 60 * 1000;
    if (Date.now() >= this.cachedToken.expiresAt - refreshThresholdMs) {
      return null;
    }
    return this.cachedToken;
  }

  public async getAccessToken(
    force = false,
    targetAccountIdentifier?: string,
  ): Promise<string> {
    const creds = await getResolvedEpicBotCredentials(targetAccountIdentifier);
    if (!creds.isConfigured) {
      throw new Error(
        "Epic account device credentials are not configured. Click '+ Add Epic Account' in Fulfillment to connect your Epic account.",
      );
    }
    const cacheKey = creds.accountId || "default";

    if (!force) {
      const cached =
        this.tokenCache.get(cacheKey) ||
        (!targetAccountIdentifier ? this.cachedToken : null);
      if (cached && Date.now() < cached.expiresAt - 15 * 60 * 1000) {
        return cached.accessToken;
      }
    }

    const pending = this.pendingRefreshes.get(cacheKey);
    if (pending) {
      const token = await pending;
      return token.accessToken;
    }

    const refreshPromise = this.executeDeviceAuth(creds);
    this.pendingRefreshes.set(cacheKey, refreshPromise);
    try {
      const token = await refreshPromise;
      this.tokenCache.set(cacheKey, token);
      if (
        !targetAccountIdentifier ||
        creds.accountId === this.cachedToken?.accountId
      ) {
        this.cachedToken = token;
      }
      return token.accessToken;
    } finally {
      this.pendingRefreshes.delete(cacheKey);
    }
  }

  private async executeDeviceAuth(
    credsInput?: EpicBotCredentials,
  ): Promise<CachedEpicToken> {
    const creds = credsInput || (await getResolvedEpicBotCredentials());
    if (!creds.isConfigured) {
      throw new Error(
        "Epic account device credentials are not configured. Click '+ Add Epic Account' in Fulfillment to connect your Epic account.",
      );
    }

    const body = new URLSearchParams();
    body.set("grant_type", "device_auth");
    body.set("account_id", creds.accountId);
    body.set("device_id", creds.deviceId);
    body.set("secret", creds.secret);

    let response = await fetch(EPIC_OAUTH_TOKEN_URL, {
      method: "POST",
      headers: {
        Authorization: creds.launcherAuth || DEFAULT_LAUNCHER_AUTH,
        "Content-Type": "application/x-www-form-urlencoded",
      },
      body: body.toString(),
      cache: "no-store",
    });

    if (
      !response.ok &&
      creds.launcherAuth !== EPIC_AUTH_CLIENTS.FORTNITE_ANDROID.basic
    ) {
      const androidRes = await fetch(EPIC_OAUTH_TOKEN_URL, {
        method: "POST",
        headers: {
          Authorization: EPIC_AUTH_CLIENTS.FORTNITE_ANDROID.basic,
          "Content-Type": "application/x-www-form-urlencoded",
        },
        body: body.toString(),
        cache: "no-store",
      });
      if (androidRes.ok) {
        response = androidRes;
      } else {
        const switchRes = await fetch(EPIC_OAUTH_TOKEN_URL, {
          method: "POST",
          headers: {
            Authorization: EPIC_AUTH_CLIENTS.FORTNITE_SWITCH.basic,
            "Content-Type": "application/x-www-form-urlencoded",
          },
          body: body.toString(),
          cache: "no-store",
        });
        if (switchRes.ok) {
          response = switchRes;
        }
      }
    }

    if (!response.ok) {
      const errorText = await response.text().catch(() => "");
      let errorMessage = `Epic OAuth token request failed (HTTP ${response.status})`;
      try {
        const errorJson = JSON.parse(errorText);
        if (errorJson.errorMessage) {
          errorMessage = `Epic OAuth error: ${errorJson.errorMessage}`;
        }
      } catch {}
      throw new Error(errorMessage);
    }

    const data = await response.json();
    const expiresInSeconds = Number(data.expires_in) || 28800; // Default 8 hours
    const expiresAt = Date.now() + expiresInSeconds * 1000;

    return {
      accessToken: data.access_token,
      tokenType: data.token_type || "bearer",
      expiresAt,
      accountId: data.account_id || creds.accountId,
      displayName: data.displayName || creds.botUsername,
    };
  }

  public async fetchWithAuth(
    url: string,
    init: RequestInit = {},
    targetAccountIdentifier?: string,
  ): Promise<Response> {
    const token = await this.getAccessToken(false, targetAccountIdentifier);

    const headers = new Headers(init.headers || {});
    headers.set("Authorization", `Bearer ${token}`);
    if (!headers.has("User-Agent")) {
      headers.set(
        "User-Agent",
        "Fortnite/++Fortnite+Release-30.10-CL-34444583 Android/11",
      );
    }

    let response = await fetch(url, {
      ...init,
      headers,
    });

    if (response.status === 401) {
      const creds = await getResolvedEpicBotCredentials(
        targetAccountIdentifier,
      );
      if (creds.accountId) {
        this.tokenCache.delete(creds.accountId);
      }
      this.cachedToken = null;
      const freshToken = await this.getAccessToken(
        true,
        targetAccountIdentifier,
      );
      headers.set("Authorization", `Bearer ${freshToken}`);

      response = await fetch(url, {
        ...init,
        headers,
      });
    }

    return response;
  }

  public clearCache(targetAccountIdentifier?: string): void {
    if (targetAccountIdentifier) {
      this.tokenCache.delete(targetAccountIdentifier);
    } else {
      this.tokenCache.clear();
      this.cachedToken = null;
      this.pendingRefresh = null;
      this.pendingRefreshes.clear();
    }
  }
}

export const epicAuthClient = new EpicAuthClient();

export async function fetchEpicAccountDisplayName(
  accountId: string,
  accessToken?: string,
): Promise<string> {
  const url = `https://account-public-service-prod.ol.epicgames.com/account/api/public/account/${encodeURIComponent(accountId)}`;
  try {
    let res: Response;
    if (accessToken) {
      res = await fetch(url, {
        headers: { Authorization: `Bearer ${accessToken}` },
        cache: "no-store",
      });
    } else {
      res = await epicAuthClient.fetchWithAuth(
        url,
        { cache: "no-store" },
        accountId,
      );
    }
    if (res.ok) {
      const data = await res.json();
      if (data?.displayName) return data.displayName;
    }
  } catch {}
  return accountId;
}


/**
 * Asks Epic to delete a device auth (the credential the bot logs in with), so
 * a removed or disconnected bot's stored secret stops working even if a copy
 * of it exists somewhere. Best effort: never throws.
 * DELETE /account/api/public/account/{accountId}/deviceAuth/{deviceId}
 */
export async function revokeEpicDeviceAuth(
  accountId: string,
  deviceId: string,
  accessToken: string,
  timeoutMs = 5000,
): Promise<boolean> {
  try {
    if (!accountId || !deviceId || !accessToken) return false;
    const response = await fetch(
      `https://account-public-service-prod.ol.epicgames.com/account/api/public/account/${encodeURIComponent(accountId)}/deviceAuth/${encodeURIComponent(deviceId)}`,
      {
        method: "DELETE",
        headers: { Authorization: `Bearer ${accessToken}` },
        cache: "no-store",
        signal: AbortSignal.timeout(timeoutMs),
      },
    );
    // 204 deleted; 404 means Epic already forgot it.
    return response.ok || response.status === 404;
  } catch {
    return false;
  }
}
