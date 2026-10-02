import "server-only";
import { cookies } from "next/headers";
import {
  randomBytes,
  randomInt,
  randomUUID,
  scryptSync,
  timingSafeEqual,
} from "node:crypto";
import { z } from "zod";
import { authClient, currentAdmin, sign } from "./auth";
import { isDemo, mutateState, readOperationalState, serviceClient } from "./repository";
import type {
  CustomerAuth,
  CustomerProfile,
  PortalState,
} from "@/lib/portal-types";
import { attachOrder, type PortalActor } from "@/lib/portal-workflow";
import { tokenHash } from "@/lib/orders";
import { hasPermission } from "@/lib/permissions";
import {
  displayNameFor,
  pickUsername,
  usernameBase,
} from "@/lib/customer-identity";
import {
  SESSION_MAX_AGE_SECONDS,
  persistentCookieOptions,
} from "@/lib/session-cookies";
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
  usernamePending = false,
  displayName = "",
): CustomerProfile {
  const now = new Date().toISOString();
  return {
    id: randomUUID(),
    authUserId,
    username,
    displayName,
    telegramUsername: "",
    phone: "",
    avatarUrl: "",
    googleConnected: google,
    usernamePending,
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
      expires: Date.now() + SESSION_MAX_AGE_SECONDS * 1000,
    }),
  ).toString("base64url");
  (await cookies()).set(
    "yl-customer",
    `${payload}.${sign("customer:" + payload)}`,
    persistentCookieOptions(),
  );
}
/** Remembers where to send the customer after an email or Google round trip. */
export async function rememberAuthRedirect(next: string, maxAge = 600) {
  (await cookies()).set("yl-auth-next", next, persistentCookieOptions(maxAge));
}
const GENERATED_LOGIN_DOMAIN = "@accounts.yeneloot.invalid";
const INVALID_LOGIN =
  "Username, email or password is incorrect. If you joined with Google, use Continue with Google.";
export const EMAIL_NOT_VERIFIED = "email_not_verified";
export class EmailNotVerifiedError extends Error {
  readonly code = EMAIL_NOT_VERIFIED;
  constructor() {
    super(
      "Your email is not verified yet. Please check your inbox or resend the verification email.",
    );
  }
}
/** Resolves a username or email to the server-only customer records. */
function findCustomerByIdentifier(
  state: Pick<PortalState, "customerProfiles" | "customerAuth">,
  raw: string,
): { profile: CustomerProfile; mapping: CustomerAuth } | null {
  const identifier = raw.trim().toLowerCase();
  if (!identifier || identifier.length > 254) return null;
  let profile: CustomerProfile | undefined, mapping: CustomerAuth | undefined;
  if (identifier.includes("@")) {
    if (
      identifier.endsWith(GENERATED_LOGIN_DOMAIN) ||
      !z.email().safeParse(identifier).success
    )
      return null;
    mapping = state.customerAuth.find(
      (a) =>
        a.recoveryEmail.toLowerCase() === identifier ||
        a.loginEmail.toLowerCase() === identifier,
    );
    profile = mapping
      ? state.customerProfiles.find((p) => p.id === mapping!.customerId)
      : undefined;
  } else {
    const username = customerUsername.safeParse(identifier);
    if (!username.success) return null;
    profile = state.customerProfiles.find((p) => p.username === username.data);
    mapping = profile
      ? state.customerAuth.find((a) => a.customerId === profile!.id)
      : undefined;
  }
  return profile && mapping ? { profile, mapping } : null;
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
const ACCOUNT_UNAVAILABLE =
  "Account could not be created. Try signing in or recovering your account.";
function verificationRedirect() {
  return `${process.env.APP_URL}/auth/callback`;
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
  if (email && email.endsWith(GENERATED_LOGIN_DOMAIN))
    throw new Error("Use a real email address");
  const emailTaken = (s: Pick<PortalState, "customerAuth">) =>
    !!email &&
    s.customerAuth.some(
      (a) =>
        a.recoveryEmail.toLowerCase() === email ||
        a.loginEmail.toLowerCase() === email,
    );
  if (emailTaken(state)) throw new Error(ACCOUNT_UNAVAILABLE);
  let authUserId: string = randomUUID();
  const loginEmail = email || `${randomUUID()}${GENERATED_LOGIN_DOMAIN}`;
  let needsConfirmation = false,
    createdAuthUser = false;
  if (!isDemo()) {
    if (email) {
      const { data, error } = await (
        await authClient()
      ).auth.signUp({
        email,
        password,
        options: {
          emailRedirectTo: verificationRedirect(),
          data: { yeneloot_username: username },
        },
      });
      if (error || !data.user || !data.user.identities?.length)
        throw new Error(ACCOUNT_UNAVAILABLE);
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
    // Supabase returns an existing unconfirmed user for a repeated sign-up.
    // Only an auth user created by this request may be rolled back.
    createdAuthUser = !(await readOperationalState()).customerProfiles.some(
      (p) => p.authUserId === authUserId,
    );
    if (!createdAuthUser) throw new Error(ACCOUNT_UNAVAILABLE);
  }
  const profile = newProfile(authUserId, username);
  try {
    await mutateState((s) => {
      if (
        s.customerProfiles.some(
          (p) => p.username === username || p.authUserId === authUserId,
        ) ||
        emailTaken(s)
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
    if (createdAuthUser)
      await serviceClient().auth.admin.deleteUser(authUserId);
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
function isEmailNotConfirmed(error: { code?: string; message?: string }) {
  return (
    error.code === "email_not_confirmed" ||
    /email not confirmed/i.test(error.message ?? "")
  );
}
/** Signs in with a YeneLoot username or the account's email address. */
export async function loginCustomer(raw: {
  identifier: string;
  password: string;
}) {
  const password = z.string().min(1).max(128).parse(raw.password);
  const found = findCustomerByIdentifier(
    await readOperationalState(),
    raw.identifier,
  );
  if (!found) {
    if (isDemo()) localPasswordHash(password);
    throw new Error(INVALID_LOGIN);
  }
  const { profile, mapping } = found;
  if (isDemo()) {
    if (
      !mapping.passwordHash ||
      !checkLocalPassword(password, mapping.passwordHash)
    )
      throw new Error(INVALID_LOGIN);
    await setLocalSession(profile);
  } else {
    const { error } = await (
      await authClient()
    ).auth.signInWithPassword({ email: mapping.loginEmail, password });
    if (error) {
      // Supabase reports an unconfirmed email only after the password matched.
      if (isEmailNotConfirmed(error)) throw new EmailNotVerifiedError();
      throw new Error(INVALID_LOGIN);
    }
  }
  await claimGuestOrders(profile);
  return profile;
}
/** Re-sends the sign-up verification email. Silent for unknown accounts. */
export async function resendVerificationEmail(identifier: string) {
  if (isDemo()) return;
  const found = findCustomerByIdentifier(
    await readOperationalState(),
    identifier,
  );
  const email = found?.mapping.recoveryEmail;
  if (!email) return;
  await (
    await authClient()
  ).auth.resend({
    type: "signup",
    email,
    options: { emailRedirectTo: verificationRedirect() },
  });
}
/** The verified recovery address for a username or email, if any. */
export async function recoveryEmailFor(identifier: string) {
  return (
    findCustomerByIdentifier(await readOperationalState(), identifier)?.mapping
      .recoveryEmail || ""
  );
}
/**
 * Completes a Supabase session created by Google OAuth or an email link:
 * creates or links the customer profile and claims guest draft orders.
 */
export async function completeOAuthProfile() {
  const { data, error } = await (await authClient()).auth.getUser();
  if (error || !data.user) throw new Error("Sign-in could not be completed");
  const user = data.user;
  const providers = Array.isArray(user.app_metadata?.providers)
    ? (user.app_metadata.providers as string[])
    : [];
  const viaGoogle =
    user.app_metadata?.provider === "google" ||
    providers.includes("google") ||
    !!user.identities?.some((i) => i.provider === "google");
  const email = (user.email || "").toLowerCase();
  const meta = user.user_metadata as Record<string, unknown> | undefined;
  const fullName = [meta?.full_name, meta?.name].find(
    (v): v is string => typeof v === "string" && v.trim().length > 0,
  );
  const current = await readOperationalState();
  const known = current.customerProfiles.find((p) => p.authUserId === user.id);
  const needsWrite =
    !known ||
    (viaGoogle && !known.googleConnected) ||
    !current.customerAuth.some((a) => a.customerId === known.id);
  const profile = !needsWrite
    ? known!
    : await mutateState((s) => {
        const now = new Date().toISOString();
        let p = s.customerProfiles.find((x) => x.authUserId === user.id);
        if (p) {
          if (viaGoogle && !p.googleConnected) {
            p.googleConnected = true;
            p.updatedAt = now;
          }
        } else {
          const requested = customerUsername.safeParse(
            user.user_metadata?.yeneloot_username ?? "",
          );
          const taken = (name: string) =>
            s.customerProfiles.some((x) => x.username === name);
          // A username chosen at sign-up wins; otherwise build a readable one
          // from the email prefix or the Google name, never a random string.
          const username =
            requested.success && !taken(requested.data)
              ? requested.data
              : pickUsername(usernameBase(email, fullName), taken, randomInt);
          p = newProfile(
            user.id,
            username,
            viaGoogle,
            false,
            displayNameFor(fullName, viaGoogle ? email : ""),
          );
          s.customerProfiles.push(p);
        }
        const owner = p;
        if (!s.customerAuth.some((a) => a.customerId === owner.id))
          s.customerAuth.push({
            id: randomUUID(),
            customerId: owner.id,
            loginEmail: email,
            recoveryEmail: email,
            passwordHash: null,
            createdAt: now,
          });
        return owner;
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
