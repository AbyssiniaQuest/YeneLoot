import "server-only";
// Future authorized integrations implement this server-only contract per seller.
// No credentials or unofficial Epic login/session automation are implemented.
export type SafeEpicProfile = {
  sellerEpicAccountId: string;
  displayName: string;
  accountReference: string | null;
};
export type EpicConnectionStatus = {
  state: "MANUAL" | "CONNECTED" | "DISCONNECTED" | "EXPIRED";
  lastRefreshedAt: string | null;
};
export interface EpicSellerAccountProvider {
  connectAccount(
    sellerEpicAccountId: string,
    returnUrl: string,
  ): Promise<{ authorizationUrl: string }>;
  disconnectAccount(sellerEpicAccountId: string): Promise<void>;
  getAccountProfile(
    sellerEpicAccountId: string,
  ): Promise<SafeEpicProfile | null>;
  getDisplayName(sellerEpicAccountId: string): Promise<string | null>;
  getConnectionStatus(
    sellerEpicAccountId: string,
  ): Promise<EpicConnectionStatus>;
  refreshConnection(sellerEpicAccountId: string): Promise<EpicConnectionStatus>;
}
// An authorized provider can later own a separate encrypted-credential-reference table.
// Admin sign-in is deliberately unrelated to any Epic authorization.
export class ManualEpicSellerAccountProvider implements EpicSellerAccountProvider {
  async connectAccount(): Promise<{ authorizationUrl: string }> {
    throw new Error(
      "Authorized Epic account connection is not configured. Add the account manually.",
    );
  }
  async disconnectAccount(): Promise<void> {}
  async getAccountProfile(): Promise<null> {
    return null;
  }
  async getDisplayName(): Promise<null> {
    return null;
  }
  async getConnectionStatus(): Promise<EpicConnectionStatus> {
    return { state: "MANUAL", lastRefreshedAt: null };
  }
  async refreshConnection(): Promise<EpicConnectionStatus> {
    return this.getConnectionStatus();
  }
}
