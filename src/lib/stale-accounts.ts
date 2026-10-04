// Picks customer accounts that look abandoned before email verification.
// Pure: the caller still confirms with Supabase Auth that the email is
// unverified before anything is deleted.
import type { CustomerAuth, CustomerProfile } from "./portal-types";

export const STALE_ACCOUNT_DAYS = 7;
export const GENERATED_LOGIN_DOMAIN = "@accounts.yeneloot.invalid";

/** CustomerAuth plus the marker written once the email is known verified. */
export type CustomerAuthRecord = CustomerAuth & { emailVerifiedAt?: string };

export type StaleSelectionState = {
  customerProfiles: CustomerProfile[];
  customerAuth: CustomerAuthRecord[];
  orders: { customerId?: string | null }[];
  conversations: { customerId?: string | null }[];
};

export function selectStaleUnverifiedCandidates(
  state: StaleSelectionState,
  now = Date.now(),
  maxAgeDays = STALE_ACCOUNT_DAYS,
  limit = 25,
) {
  const cutoff = now - maxAgeDays * 86_400_000;
  const withOrders = new Set(
      state.orders.map((o) => o.customerId).filter(Boolean) as string[],
    ),
    withChats = new Set(
      state.conversations.map((c) => c.customerId).filter(Boolean) as string[],
    );
  const result: { profile: CustomerProfile; mapping: CustomerAuthRecord }[] = [];
  for (const profile of state.customerProfiles) {
    const created = Date.parse(profile.createdAt);
    if (!Number.isFinite(created) || created >= cutoff) continue;
    if (profile.googleConnected) continue;
    if (withOrders.has(profile.id) || withChats.has(profile.id)) continue;
    const mapping = state.customerAuth.find((a) => a.customerId === profile.id);
    if (!mapping || mapping.emailVerifiedAt) continue;
    // Username-only accounts use a generated, pre-confirmed login: never stale.
    if (!mapping.recoveryEmail) continue;
    if (mapping.loginEmail.toLowerCase().endsWith(GENERATED_LOGIN_DOMAIN))
      continue;
    // Email sign-ups store the same address for login and recovery.
    if (mapping.loginEmail.toLowerCase() !== mapping.recoveryEmail.toLowerCase())
      continue;
    result.push({ profile, mapping });
  }
  result.sort((a, b) => a.profile.createdAt.localeCompare(b.profile.createdAt));
  return result.slice(0, limit);
}
