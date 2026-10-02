import "server-only";
import { cookies } from "next/headers";
import {
  randomBytes,
  randomUUID,
  scryptSync,
  timingSafeEqual,
} from "node:crypto";
import { z } from "zod";
import { authClient, currentAdmin, sign } from "./auth";
import { isDemo, mutateState, readOperationalState, serviceClient } from "./repository";
import type { CustomerProfile } from "@/lib/portal-types";
import { attachOrder, type PortalActor } from "@/lib/portal-workflow";
import { tokenHash } from "@/lib/orders";
import { hasPermission } from "@/lib/permissions";
export const customerUsername = z
  .string()
  .trim()
  .toLowerCase()
  .regex(
    /^[a-z][a-z0-9_]{2,23}$/,
    "Use 3–24 letters, numbers or underscores, starting with a letter",
  );
export const customerPassword = z
  .string()
  .min(12, "Use at least 12 characters for your YeneLoot password")
  .max(128);
export function safeNext(value: string | null | undefined) {
  return value &&
    (/^\/(account|order|request)(\/|\?|$)/.test(value) ||
      /^\/fortnite\/vbucks(?:\/[^/?#]+)?(?:\?.*)?$/.test(value)) &&
    !/[\\\r\n]/.test(value)
    ? value
    : "/account";
}
function localPasswordHash(password: string) {
  const salt = randomBytes(24).toString("hex");
  return `${salt}:${scryptSync(password, salt, 64).toString("hex")}`;
}
function checkLocalPassword(password: string, hash: string) {
  const [salt, key] = hash.split(":");
  if (!salt || !key) return false;
  const stored = Buffer.from(key, "hex"),
    result = scryptSync(password, salt, 64);
  return stored.length === result.length && timingSafeEqual(stored, result);
}
function newProfile(
  authUserId: string,
  username: string,
  google = false,
): CustomerProfile {
  const now = new Date().toISOString();
  return {
    id: randomUUID(),
    authUserId,
    username,
    displayName: "",
    telegramUsername: "",
    phone: "",
    avatarUrl: "",
    googleConnected: google,
    usernamePending: google,
    sessionVersion: 1,
    gamingAccounts: [],
    createdAt: now,
    updatedAt: now,
  };
}
async function setLocalSession(profile: CustomerProfile) {
  const payload = Buffer.from(
    JSON.stringify({
      id: profile.id,
      version: profile.sessionVersion,
      expires: Date.now() + 7 * 86400000,
    }),
  ).toString("base64url");
  (await cookies()).set(
    "yl-customer",
    `${payload}.${sign("customer:" + payload)}`,
    {
      httpOnly: true,
      sameSite: "lax",
      secure: false,
      path: "/",
      maxAge: 7 * 86400,
    },
  );
}
export async function currentCustomer(): Promise<CustomerProfile | null> {
  if (isDemo()) {
    const token = (await cookies()).get("yl-customer")?.value;
    if (!token) return null;
    const [payload, signature] = token.split(".");
    if (!payload || !signature || signature !== sign("customer:" + payload))
      return null;
    try {
      const session = JSON.parse(
        Buffer.from(payload, "base64url").toString(),
      ) as { id: string; version: number; expires: number };
      if (session.expires < Date.now()) return null;
      return (
        (await readOperationalState()).customerProfiles.find(
          (p) => p.id === session.id && p.sessionVersion === session.version,
        ) ?? null
      );
    } catch {
      return null;
    }
  }
  const { data, error } = await (await authClient()).auth.getUser();
  if (error || !data.user) return null;
  const result = await serviceClient()
    .from("customer_profiles")
    .select("data")
    .eq("data->>authUserId", data.user.id)
    .maybeSingle();
  if (result.error) throw new Error("Customer profile temporarily unavailable");
  return result.data?.data ?? null;
}
export async function requireCustomer() {
  const profile = await currentCustomer();
  if (!profile) throw new Error("Unauthorized");
  return profile;
}
export async function portalActor(staff = false): Promise<PortalActor> {
  if (staff) {
    const admin = await currentAdmin();
    if (!admin || !hasPermission(admin.role, "chats"))
      throw new Error("Forbidden: staff conversation access required");
    return { kind: "ADMIN", id: admin.id, role: admin.role };
  }
  return { kind: "CUSTOMER", id: (await requireCustomer()).id };
}
export async function claimGuestOrders(profile: CustomerProfile) {
  const jar = await cookies();
  const tokens = new Map(
    jar
      .getAll()
      .filter((c) => c.name.startsWith("yl-order-"))
      .map((c) => [c.name.slice(9), tokenHash(c.value)]),
  );
  if (!tokens.size) return;
  await mutateState((s) => {
    for (const order of s.orders)
      if (!order.customerId && tokens.get(order.id) === order.accessTokenHash)
        attachOrder(s, order, profile);
  });
}
export async function registerCustomer(raw: {
  username: string;
  password: string;
  email?: string;
}) {
  const username = customerUsername.parse(raw.username),
    password = customerPassword.parse(raw.password);
  const state = await readOperationalState();
  if (state.customerProfiles.some((p) => p.username === username))
    throw new Error("That username is unavailable");
  const email = raw.email?.trim().toLowerCase() || "";
  if (state.settings.customerEmailRequired && !email)
    throw new Error("An email address is required for new accounts");
  if (email) z.email().parse(email);
  let authUserId: string = randomUUID();
  const loginEmail = email || `${randomUUID()}@accounts.yeneloot.invalid`;
  let needsConfirmation = false;
  if (!isDemo()) {
    if (email) {
      const { data, error } = await (
        await authClient()
      ).auth.signUp({
        email,
        password,
        options: {
          emailRedirectTo: `${process.env.APP_URL}/auth/callback`,
          data: { yeneloot_username: username },
        },
      });
      if (error || !data.user || !data.user.identities?.length)
        throw new Error(
          "Account could not be created. Try signing in or recovering your account.",
        );
      authUserId = data.user.id;
      needsConfirmation = !data.session;
    } else {
      const { data, error } = await serviceClient().auth.admin.createUser({
        email: loginEmail,
        password,
        email_confirm: true,
        user_metadata: { yeneloot_username: username },
      });
      if (error || !data.user) throw new Error("Account could not be created");
      authUserId = data.user.id;
    }
  }
  const profile = newProfile(authUserId, username);
  try {
    await mutateState((s) => {
      if (
        s.customerProfiles.some(
          (p) => p.username === username || p.authUserId === authUserId,
        )
      )
        throw new Error("That account is unavailable");
      s.customerProfiles.push(profile);
      s.customerAuth.push({
        id: randomUUID(),
        customerId: profile.id,
        loginEmail,
        recoveryEmail: email,
        passwordHash: isDemo() ? localPasswordHash(password) : null,
        createdAt: profile.createdAt,
      });
    });
  } catch (error) {
    if (!isDemo()) await serviceClient().auth.admin.deleteUser(authUserId);
    throw error;
  }
  if (needsConfirmation) return { needsConfirmation: true };
  if (isDemo()) await setLocalSession(profile);
  else if (!email) {
    const { error } = await (
      await authClient()
    ).auth.signInWithPassword({ email: loginEmail, password });
    if (error) throw new Error("Account created. Please sign in to continue.");
  }
  await claimGuestOrders(profile);
  return { needsConfirmation: false };
}
export async function loginCustomer(raw: {
  username: string;
  password: string;
}) {
  const username = customerUsername.parse(raw.username),
    password = z.string().min(1).max(128).parse(raw.password);
  const s = await readOperationalState(),
    profile = s.customerProfiles.find((p) => p.username === username),
    mapping = s.customerAuth.find((a) => a.customerId === profile?.id);
  if (!profile || !mapping) {
    if (isDemo()) localPasswordHash(password);
    throw new Error("Username or password is incorrect");
  }
  if (isDemo()) {
    if (
      !mapping.passwordHash ||
      !checkLocalPassword(password, mapping.passwordHash)
    )
      throw new Error("Username or password is incorrect");
    await setLocalSession(profile);
  } else {
    const { error } = await (
      await authClient()
    ).auth.signInWithPassword({ email: mapping.loginEmail, password });
    if (error)
      throw new Error(
        "Sign-in failed. Check your credentials and confirm your email if one was provided.",
      );
  }
  await claimGuestOrders(profile);
  return profile;
}
export async function completeOAuthProfile() {
  const { data, error } = await (await authClient()).auth.getUser();
  if (error || !data.user) throw new Error("Sign-in could not be completed");
  const user = data.user;
  const profile = await mutateState((s) => {
    const existing = s.customerProfiles.find((p) => p.authUserId === user.id);
    if (existing) return existing;
    const p = newProfile(
      user.id,
      `player_${randomBytes(6).toString("hex")}`,
      true,
    );
    s.customerProfiles.push(p);
    s.customerAuth.push({
      id: randomUUID(),
      customerId: p.id,
      loginEmail: user.email || "",
      recoveryEmail: user.email || "",
      passwordHash: null,
      createdAt: p.createdAt,
    });
    return p;
  });
  await claimGuestOrders(profile);
  return profile;
}
export async function logoutCustomer() {
  if (isDemo()) (await cookies()).delete("yl-customer");
  else await (await authClient()).auth.signOut();
}
export async function changeCustomerPassword(
  profile: CustomerProfile,
  oldPassword: string,
  newPassword: string,
) {
  customerPassword.parse(newPassword);
  const s = await readOperationalState(),
    mapping = s.customerAuth.find((a) => a.customerId === profile.id);
  if (!mapping) throw new Error("Account sign-in information is unavailable");
  if (isDemo()) {
    if (
      !mapping.passwordHash ||
      !checkLocalPassword(oldPassword, mapping.passwordHash)
    )
      throw new Error("Current password is incorrect");
    const updated = await mutateState((state) => {
      state.customerAuth.find((a) => a.id === mapping.id)!.passwordHash =
        localPasswordHash(newPassword);
      const p = state.customerProfiles.find((p) => p.id === profile.id)!;
      p.sessionVersion++;
      return p;
    });
    await setLocalSession(updated);
  } else {
    const client = await authClient();
    const recovery = (await cookies()).get("yl-recovery")?.value;
    const validRecovery =
      recovery ===
      sign(
        `recovery:${profile.authUserId}:${Math.floor(Date.now() / 3600000)}`,
      );
    if (!validRecovery) {
      const { error } = await client.auth.signInWithPassword({
        email: mapping.loginEmail,
        password: oldPassword,
      });
      if (error) throw new Error("Current password is incorrect");
    }
    const { error } = await client.auth.updateUser({ password: newPassword });
    if (error) throw new Error("Password could not be changed");
    (await cookies()).delete("yl-recovery");
    await client.auth.signOut({ scope: "others" });
  }
}
