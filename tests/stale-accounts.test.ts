import { describe, expect, it } from "vitest";
import {
  selectStaleUnverifiedCandidates,
  type StaleSelectionState,
} from "@/lib/stale-accounts";
import type { CustomerAuth, CustomerProfile } from "@/lib/portal-types";

const NOW = Date.UTC(2026, 9, 5);
const days = (n: number) => new Date(NOW - n * 86_400_000).toISOString();

function profile(id: string, createdAt: string, extra: Partial<CustomerProfile> = {}): CustomerProfile {
  return {
    id,
    authUserId: `auth-${id}`,
    username: id,
    displayName: "",
    telegramUsername: "",
    phone: "",
    avatarUrl: "",
    googleConnected: false,
    usernamePending: false,
    sessionVersion: 1,
    gamingAccounts: [],
    createdAt,
    updatedAt: createdAt,
    ...extra,
  };
}
function auth(customerId: string, email: string, extra: Partial<CustomerAuth> & { emailVerifiedAt?: string } = {}) {
  return {
    id: `map-${customerId}`,
    customerId,
    loginEmail: email,
    recoveryEmail: email,
    passwordHash: null,
    createdAt: days(10),
    ...extra,
  };
}
function state(over: Partial<StaleSelectionState> = {}): StaleSelectionState {
  return {
    customerProfiles: [],
    customerAuth: [],
    orders: [],
    conversations: [],
    ...over,
  };
}

describe("stale unverified account selection", () => {
  it("picks old email sign-ups with no orders or chats", () => {
    const result = selectStaleUnverifiedCandidates(
      state({
        customerProfiles: [profile("old", days(8))],
        customerAuth: [auth("old", "old@example.com")],
      }),
      NOW,
    );
    expect(result.map((r) => r.profile.id)).toEqual(["old"]);
  });
  it("leaves recent accounts alone, including exactly 7 days old", () => {
    const result = selectStaleUnverifiedCandidates(
      state({
        customerProfiles: [profile("new", days(2)), profile("edge", days(7))],
        customerAuth: [auth("new", "n@example.com"), auth("edge", "e@example.com")],
      }),
      NOW,
    );
    expect(result).toEqual([]);
  });
  it("never selects accounts with orders or conversations", () => {
    const result = selectStaleUnverifiedCandidates(
      state({
        customerProfiles: [profile("ordered", days(30)), profile("chatted", days(30)), profile("idle", days(30))],
        customerAuth: [
          auth("ordered", "a@example.com"),
          auth("chatted", "b@example.com"),
          auth("idle", "c@example.com"),
        ],
        orders: [{ customerId: "ordered" }, { customerId: null }],
        conversations: [{ customerId: "chatted" }],
      }),
      NOW,
    );
    expect(result.map((r) => r.profile.id)).toEqual(["idle"]);
  });
  it("skips username-only, Google, already verified and mismatched accounts", () => {
    const result = selectStaleUnverifiedCandidates(
      state({
        customerProfiles: [
          profile("username", days(30)),
          profile("google", days(30), { googleConnected: true }),
          profile("verified", days(30)),
          profile("changed", days(30)),
          profile("noauth", days(30)),
        ],
        customerAuth: [
          auth("username", "abc@accounts.yeneloot.invalid", { recoveryEmail: "" }),
          auth("google", "g@gmail.com"),
          auth("verified", "v@example.com", { emailVerifiedAt: days(20) }),
          auth("changed", "x@accounts.yeneloot.invalid", { recoveryEmail: "real@example.com" }),
        ],
      }),
      NOW,
    );
    expect(result).toEqual([]);
  });
  it("returns the oldest first and respects the batch limit", () => {
    const profiles = ["a", "b", "c", "d"].map((id, i) => profile(id, days(40 - i)));
    const result = selectStaleUnverifiedCandidates(
      state({
        customerProfiles: [...profiles].reverse(),
        customerAuth: profiles.map((p) => auth(p.id, `${p.id}@example.com`)),
      }),
      NOW,
      7,
      3,
    );
    expect(result.map((r) => r.profile.id)).toEqual(["a", "b", "c"]);
  });
});
