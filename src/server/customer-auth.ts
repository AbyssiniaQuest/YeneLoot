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
import {
  invalidateHostedState,
  isDemo,
  mutateState,
  readOperationalState,
  serviceClient,
} from "./repository";
import type { State } from "@/lib/types";
import type {
  CustomerAuth,
  CustomerProfile,
  PortalState,
} from "@/lib/portal-types";
import { attachOrder, type PortalActor } from "@/lib/portal-workflow";
import { requestOrders } from "@/lib/cart-workflow";
import { tokenHash } from "@/lib/orders";
import { hasPermission } from "@/lib/permissions";
import {
  displayNameFor,
  generateUsernameForEmail,
  isGeneratedLoginEmail,
  pickUsername,
  safeNext,
  usernameBase,
} from "@/lib/customer-identity";
import {
  SESSION_MAX_AGE_SECONDS,
  persistentCookieOptions,
  secureCookies,
} from "@/lib/session-cookies";
import {
  MAX_PASSWORD_LENGTH,
  MIN_PASSWORD_LENGTH,
  PASSWORD_TOO_COMMON,
  PASSWORD_TOO_SHORT,
  passwordProblem,
} from "@/lib/customer-password";
import { FieldError } from "@/lib/app-errors";
import {
  ACCOUNT_UNAVAILABLE,
  GENERIC_ACCOUNT_FAILURE,
  classifyAuthFailure,
  signUpFailureField,
  signUpFailureMessage,
  type AuthFailure,
} from "@/lib/auth-errors";
import {
  RECOVERY_COOKIE,
  createRecoveryToken,
  verifyRecoveryToken,
} from "@/lib/recovery-cookie";
import {
  STALE_ACCOUNT_DAYS,
  selectStaleUnverifiedCandidates,
  type CustomerAuthRecord,
} from "@/lib/stale-accounts";
export { safeNext };
export const customerUsername = z
  .string()
  .trim()
  .toLowerCase()
  .regex(
    /^[a-z][a-z0-9_]{2,23}$/,
    "Use 3–24 letters, numbers or underscores, starting with a letter",
  );
// Owner decision: customers need at least 8 characters (Supabase Auth's own
// minimum password length must be 8 or lower), and no very common passwords.
export const customerPassword = z
  .string()
  .min(MIN_PASSWORD_LENGTH, PASSWORD_TOO_SHORT)
  .max(MAX_PASSWORD_LENGTH, "Use at most 128 characters for your password")
  .refine((value) => passwordProblem(value) !== PASSWORD_TOO_COMMON, {
    message: PASSWORD_TOO_COMMON,
  });
/** Throws a password FieldError when the password is not acceptable. */
export function assertPasswordAllowed(
  password: string,
  context: { username?: string | null; email?: string | null } = {},
) {
  const problem = passwordProblem(password, context);
  if (problem) throw new FieldError("password", problem);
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
// Two readable (not HttpOnly) hints for the storefront shell: "has signed in
// on this device" picks the default sign-in tab, "signed in" lets the header
// show "Sign in" only when logged out. Neither grants any access.
export const RETURNING_COOKIE = "yl-returning";
export const SIGNED_IN_COOKIE = "yl-signed-in";
async function setSessionHints() {
  const jar = await cookies(),
    base = {
      sameSite: "lax" as const,
      secure: secureCookies(),
      path: "/",
    };
  jar.set(RETURNING_COOKIE, "1", { ...base, maxAge: 365 * 86400 });
  jar.set(SIGNED_IN_COOKIE, "1", { ...base, maxAge: SESSION_MAX_AGE_SECONDS });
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
/** A wrong password or login: the only failures the limiter counts. */
export class InvalidCredentialsError extends Error {
  readonly field?: string;
  constructor(message = INVALID_LOGIN, field?: string) {
    super(message);
    this.name = "InvalidCredentialsError";
    this.field = field;
  }
}
/** Sign-in refused after a Google or email-link round trip. */
export class OAuthRefusedError extends Error {
  readonly notice: "account-exists" | "email-unverified";
  constructor(notice: "account-exists" | "email-unverified") {
    super(
      notice === "account-exists"
        ? "An account with this email already exists. Sign in with your email and password instead."
        : "Your email address is not verified yet. Check your inbox for the verification link.",
    );
    this.name = "OAuthRefusedError";
    this.notice = notice;
  }
}
const sameEmail = (a: string, b: string) =>
  !!a && !!b && a.toLowerCase() === b.toLowerCase();
function mappingHasEmail(a: CustomerAuth, email: string) {
  return sameEmail(a.recoveryEmail, email) || sameEmail(a.loginEmail, email);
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
/** Attaches guest orders held by this browser to the account. Returns how many. */
export async function claimGuestOrders(profile: CustomerProfile) {
  const jar = await cookies();
  const tokens = new Map(
    jar
      .getAll()
      .filter((c) => c.name.startsWith("yl-order-"))
      .map((c) => [c.name.slice(9), tokenHash(c.value)]),
  );
  if (!tokens.size) return 0;
  return mutateState((s) => {
    let claimed = 0;
    for (const order of s.orders)
      if (!order.customerId && tokens.get(order.id) === order.accessTokenHash) {
        attachOrder(s, order, profile);
        claimed++;
      }
    return claimed;
  });
}
/**
 * Where to send a customer after sign-in. An order link whose order is not on
 * this account (for example the guest cookie did not arrive) goes to the
 * orders list with a notice instead of a 404 payment page.
 */
export async function resolveAuthDestination(
  next: string,
  profile: CustomerProfile,
) {
  const lost = "/account/orders?notice=order-not-found";
  const direct = /^\/(?:account\/orders|order)\/([^/?#]+)/.exec(next);
  const request = /^\/request\/([^/?#]+)/.exec(next);
  if (!direct && !request) return next;
  const s = await readOperationalState();
  if (direct) {
    const order = s.orders.find((o) => o.id === direct[1]);
    return order && order.customerId === profile.id ? next : lost;
  }
  const orders = requestOrders(s, request![1]);
  return orders.length && orders.every((o) => o.customerId === profile.id)
    ? next
    : lost;
}
function verificationRedirect() {
  return `${process.env.APP_URL}/auth/callback`;
}
function logAuthFailure(context: string, error: AuthFailure) {
  // Codes and statuses only: never the email, password or tokens.
  console.error(`[customer-auth] ${context} failed`, {
    code: error?.code,
    status: error?.status,
    kind: classifyAuthFailure(error),
  });
}
function failure(error: AuthFailure, context: string): Error {
  logAuthFailure(context, error);
  const message = signUpFailureMessage(error),
    field = signUpFailureField(error);
  return field ? new FieldError(field, message) : new Error(message);
}
const emailInUse = (
  s: Pick<PortalState, "customerAuth">,
  email: string,
  exceptCustomerId?: string,
) =>
  !!email &&
  s.customerAuth.some(
    (a) => a.customerId !== exceptCustomerId && mappingHasEmail(a, email),
  );
const hasActivity = (
  s: Pick<State, "orders" | "conversations">,
  customerId: string,
) =>
  s.orders.some((o) => o.customerId === customerId) ||
  s.conversations.some((c) => c.customerId === customerId);
/**
 * True when this email already belongs to an account that was started but
 * never verified (and has done nothing since): a retry of the same sign-up.
 * Anything else, including every verified account, stays "unavailable".
 */
async function isPendingSignup(
  state: State,
  found: { profile: CustomerProfile; mapping: CustomerAuth },
  email: string,
) {
  if (isDemo()) return false;
  const { profile, mapping } = found;
  if (
    !sameEmail(mapping.recoveryEmail, email) ||
    !sameEmail(mapping.loginEmail, email) ||
    profile.googleConnected ||
    (mapping as CustomerAuthRecord).emailVerifiedAt ||
    hasActivity(state, profile.id) ||
    Date.now() - Date.parse(profile.createdAt) > STALE_ACCOUNT_DAYS * 86_400_000
  )
    return false;
  const { data, error } = await serviceClient().auth.admin.getUserById(
    profile.authUserId,
  );
  if (error || !data.user) return false;
  return !data.user.email_confirmed_at && !data.user.confirmed_at;
}
export async function registerCustomer(raw: {
  username?: string;
  password: string;
  email?: string;
  noEmail?: boolean;
}) {
  const state = await readOperationalState();
  const email = (raw.email ?? "").trim().toLowerCase(),
    requestedName = (raw.username ?? "").trim();
  if (email) {
    if (email.length > 254 || !z.email().safeParse(email).success)
      throw new FieldError("email", "Enter a valid email address");
    if (isGeneratedLoginEmail(email))
      throw new FieldError("email", "Use a real email address");
  } else {
    if (state.settings.customerEmailRequired)
      throw new FieldError(
        "email",
        "An email address is required for new accounts",
      );
    if (!requestedName)
      throw new FieldError(
        "email",
        "Enter your email address, or choose a username if you don't have one",
      );
    if (!raw.noEmail)
      throw new FieldError(
        "noEmail",
        "Please confirm you don't have an email and can't reset your password",
      );
  }
  const takenIn = (s: Pick<PortalState, "customerProfiles">) => (name: string) =>
    s.customerProfiles.some((p) => p.username === name);
  let username: string;
  if (requestedName) {
    const parsed = customerUsername.safeParse(requestedName);
    if (!parsed.success)
      throw new FieldError("username", parsed.error.issues[0].message);
    username = parsed.data;
  } else username = generateUsernameForEmail(email, takenIn(state), randomInt);
  assertPasswordAllowed(raw.password, { username, email });
  const password = raw.password;
  if (email) {
    const existing = findCustomerByIdentifier(state, email);
    if (existing || emailInUse(state, email)) {
      // A retry of a sign-up that never got verified: send the link again and
      // show the same "check your inbox" result a fresh sign-up gets.
      if (existing && (await isPendingSignup(state, existing, email))) {
        const { error } = await (
          await authClient()
        ).auth.resend({
          type: "signup",
          email,
          options: { emailRedirectTo: verificationRedirect() },
        });
        if (error) throw failure(error, "resend verification");
        return { needsConfirmation: true };
      }
      throw new Error(ACCOUNT_UNAVAILABLE);
    }
  }
  if (requestedName && takenIn(state)(username))
    throw new FieldError("username", "That username is unavailable");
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
      if (error) throw failure(error, "sign-up");
      // No identities means the address already belongs to a verified account.
      if (!data.user || !data.user.identities?.length)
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
      if (error || !data.user) {
        if (error) logAuthFailure("create username-only user", error);
        throw new Error(
          error ? signUpFailureMessage(error) : GENERIC_ACCOUNT_FAILURE,
        );
      }
      authUserId = data.user.id;
    }
    // Supabase returns an existing unconfirmed user for a repeated sign-up.
    // Only an auth user created by this request may be rolled back.
    createdAuthUser = !(await readOperationalState()).customerProfiles.some(
      (p) => p.authUserId === authUserId,
    );
    if (!createdAuthUser) throw new Error(ACCOUNT_UNAVAILABLE);
  }
  let profile!: CustomerProfile;
  try {
    await mutateState((s) => {
      if (
        s.customerProfiles.some((p) => p.authUserId === authUserId) ||
        emailInUse(s, email)
      )
        throw new Error("That account is unavailable");
      let name = username;
      if (takenIn(s)(name)) {
        if (requestedName)
          throw new FieldError("username", "That username is unavailable");
        name = generateUsernameForEmail(email, takenIn(s), randomInt);
      }
      profile = newProfile(authUserId, name);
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
  await setSessionHints();
  await claimGuestOrders(profile);
  return { needsConfirmation: false };
}
function isEmailNotConfirmed(error: { code?: string; message?: string }) {
  return (
    error.code === "email_not_confirmed" ||
    /email not confirmed/i.test(error.message ?? "")
  );
}
/** Records that Supabase Auth now logs this customer in with `email`. */
async function applyVerifiedEmail(mappingId: string, email: string) {
  await mutateState((s) => {
    const mapping = s.customerAuth.find((a) => a.id === mappingId);
    if (!mapping) return;
    if (emailInUse(s, email, mapping.customerId))
      throw new Error("That email address can't be used");
    mapping.loginEmail = email;
    mapping.recoveryEmail = email;
    (mapping as CustomerAuthRecord).emailVerifiedAt = new Date().toISOString();
  });
}
/**
 * A username-only account that verified an email through Supabase now logs in
 * with it. When the verification link was opened somewhere that never reached
 * our callback, pick the change up the next time the old login fails.
 */
async function syncVerifiedLoginEmail(
  profile: CustomerProfile,
  mapping: CustomerAuth,
) {
  if (isDemo() || !isGeneratedLoginEmail(mapping.loginEmail)) return null;
  const { data, error } = await serviceClient().auth.admin.getUserById(
    profile.authUserId,
  );
  const user = data?.user,
    email = (user?.email ?? "").toLowerCase();
  if (
    error ||
    !user ||
    !email ||
    isGeneratedLoginEmail(email) ||
    !(user.email_confirmed_at || user.confirmed_at)
  )
    return null;
  try {
    await applyVerifiedEmail(mapping.id, email);
  } catch {
    return null;
  }
  return email;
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
    throw new InvalidCredentialsError();
  }
  const { profile, mapping } = found;
  if (isDemo()) {
    if (
      !mapping.passwordHash ||
      !checkLocalPassword(password, mapping.passwordHash)
    )
      throw new InvalidCredentialsError();
    await setLocalSession(profile);
  } else {
    const client = await authClient();
    let { error } = await client.auth.signInWithPassword({
      email: mapping.loginEmail,
      password,
    });
    if (error && !isEmailNotConfirmed(error)) {
      const kind = classifyAuthFailure(error);
      if (kind === "request-rate-limit" || kind === "email-rate-limit")
        throw new Error(
          "Too many attempts. Please wait a few minutes and try again.",
        );
      if (
        kind === "unavailable" ||
        error.name === "AuthRetryableFetchError" ||
        error.status === 0
      ) {
        logAuthFailure("sign-in", error);
        throw new Error(GENERIC_ACCOUNT_FAILURE);
      }
      // The login address may have changed when an email was verified.
      const synced = await syncVerifiedLoginEmail(profile, mapping);
      if (synced)
        ({ error } = await client.auth.signInWithPassword({
          email: synced,
          password,
        }));
    }
    if (error) {
      // Supabase reports an unconfirmed email only after the password matched.
      if (isEmailNotConfirmed(error)) throw new EmailNotVerifiedError();
      throw new InvalidCredentialsError();
    }
  }
  await setSessionHints();
  await claimGuestOrders(profile);
  return profile;
}
/**
 * Re-sends the sign-up verification email. Silent for unknown accounts;
 * throws when sending fails so the caller can log it.
 */
export async function resendVerificationEmail(identifier: string) {
  if (isDemo()) return;
  const found = findCustomerByIdentifier(
    await readOperationalState(),
    identifier,
  );
  const email = found?.mapping.recoveryEmail;
  if (!email) return;
  const { error } = await (
    await authClient()
  ).auth.resend({
    type: "signup",
    email,
    options: { emailRedirectTo: verificationRedirect() },
  });
  if (error) throw failure(error, "resend verification");
}
/** Sends the password-reset link. Silent for unknown accounts; throws on failure. */
export async function sendRecoveryEmail(identifier: string) {
  if (isDemo()) return;
  const found = findCustomerByIdentifier(
    await readOperationalState(),
    identifier,
  );
  const email = found?.mapping.recoveryEmail;
  if (!email) return;
  const { error } = await (
    await authClient()
  ).auth.resetPasswordForEmail(email, {
    redirectTo: `${process.env.APP_URL}/auth/callback?flow=recovery`,
  });
  if (error) throw failure(error, "password recovery");
}
/**
 * Fixes a wrong email on a sign-up that was never verified. There is no
 * session yet, so the password chosen at sign-up proves it is the same person.
 * The unverified account is replaced by a fresh one for the new address.
 */
export async function changeSignupEmail(raw: {
  currentEmail: string;
  newEmail: string;
  password: string;
}) {
  if (isDemo()) throw new Error("There is no pending email verification");
  const state = await readOperationalState(true);
  const current = raw.currentEmail.trim().toLowerCase();
  const found = current.includes("@")
    ? findCustomerByIdentifier(state, current)
    : null;
  const unavailable = new Error(
    "That sign-up can't be changed. Sign in, or start a new sign-up.",
  );
  if (!found || !(await isPendingSignup(state, found, current)))
    throw unavailable;
  const { profile, mapping } = found;
  // Unverified accounts answer a correct password with "email not confirmed".
  const probe = await (
    await authClient()
  ).auth.signInWithPassword({
    email: mapping.loginEmail,
    password: raw.password,
  });
  if (!probe.error) {
    await (await authClient()).auth.signOut({ scope: "local" });
    throw unavailable;
  }
  if (!isEmailNotConfirmed(probe.error)) throw new InvalidCredentialsError();
  // Registering the new address first means a failure leaves the old sign-up
  // untouched. The same address just re-sends the link.
  const next = await registerCustomer({
    email: raw.newEmail,
    password: raw.password,
  });
  if (!sameEmail(raw.newEmail.trim(), current))
    await deleteCustomerRows([{ profile, mapping }], true);
  return next;
}
/** Deletes customer rows directly: hosted portal tables only ever upsert. */
async function deleteCustomerRows(
  items: { profile: CustomerProfile; mapping: CustomerAuth }[],
  withAuthUsers = false,
) {
  if (!items.length || isDemo()) return;
  const client = serviceClient();
  if (withAuthUsers)
    for (const { profile } of items) {
      const { error } = await client.auth.admin.deleteUser(profile.authUserId);
      if (error && error.status !== 404) logAuthFailure("delete user", error);
    }
  await client
    .from("customer_auth_mappings")
    .delete()
    .in(
      "id",
      items.map((i) => i.mapping.id),
    );
  await client
    .from("customer_profiles")
    .delete()
    .in(
      "id",
      items.map((i) => i.profile.id),
    );
  invalidateHostedState();
}
/**
 * Removes sign-ups that were never verified, are older than a week and have
 * no orders or chats. Confirms with Supabase Auth first; verified accounts
 * are marked so they are not re-checked. Safe to call on every worker tick.
 */
export async function cleanupStaleUnverifiedAccounts(
  options: { now?: number; maxAgeDays?: number; limit?: number } = {},
) {
  const result = { checked: 0, removed: 0, markedVerified: 0 };
  if (isDemo()) return result;
  const state = await readOperationalState(true),
    candidates = selectStaleUnverifiedCandidates(
      state,
      options.now ?? Date.now(),
      options.maxAgeDays ?? STALE_ACCOUNT_DAYS,
      options.limit ?? 25,
    );
  result.checked = candidates.length;
  if (!candidates.length) return result;
  const client = serviceClient(),
    remove: { profile: CustomerProfile; mapping: CustomerAuth }[] = [],
    verified: string[] = [];
  for (const candidate of candidates) {
    const { profile, mapping } = candidate;
    const { data, error } = await client.auth.admin.getUserById(
      profile.authUserId,
    );
    if (error && error.status !== 404 && !/not found/i.test(error.message))
      continue; // transient: try again on a later run
    const user = data?.user ?? null;
    if (user && (user.email_confirmed_at || user.confirmed_at)) {
      verified.push(mapping.id);
      continue;
    }
    // Last guard against a race: never remove an account that has orders.
    const orders = await client
      .from("orders")
      .select("id")
      .eq("data->>customerId", profile.id)
      .limit(1);
    if (orders.error || orders.data?.length) continue;
    if (user) {
      const removed = await client.auth.admin.deleteUser(user.id);
      if (removed.error) continue;
    }
    remove.push(candidate);
  }
  await deleteCustomerRows(remove);
  if (verified.length)
    await mutateState((s) => {
      for (const id of verified) {
        const mapping = s.customerAuth.find((a) => a.id === id);
        if (mapping)
          (mapping as CustomerAuthRecord).emailVerifiedAt ??=
            new Date().toISOString();
      }
    });
  result.removed = remove.length;
  result.markedVerified = verified.length;
  return result;
}
/**
 * Completes a Supabase session created by Google OAuth or an email link:
 * creates or links the customer profile and claims guest draft orders.
 *
 * Integrity rules: a profile is only created for a CONFIRMED email, and an
 * email that already belongs to another customer is refused rather than
 * attached to a second profile, so nobody can take over an account by
 * arriving with the same address through another provider.
 */
export async function completeOAuthProfile() {
  const client = await authClient();
  const { data, error } = await client.auth.getUser();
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
  const confirmed = !!(user.email_confirmed_at || user.confirmed_at);
  const meta = user.user_metadata as Record<string, unknown> | undefined;
  const fullName = [meta?.full_name, meta?.name].find(
    (v): v is string => typeof v === "string" && v.trim().length > 0,
  );
  const current = await readOperationalState();
  const known = current.customerProfiles.find((p) => p.authUserId === user.id);
  const knownMapping = known
    ? current.customerAuth.find((a) => a.customerId === known.id)
    : undefined;
  // A username-only account that just verified its email now logs in with it.
  const emailChanged =
    !!known &&
    !!knownMapping &&
    confirmed &&
    !!email &&
    !isGeneratedLoginEmail(email) &&
    isGeneratedLoginEmail(knownMapping.loginEmail);
  const markVerified =
    !!knownMapping &&
    confirmed &&
    sameEmail(knownMapping.recoveryEmail, email) &&
    !(knownMapping as CustomerAuthRecord).emailVerifiedAt;
  const needsWrite =
    !known ||
    (viaGoogle && !known.googleConnected) ||
    !knownMapping ||
    emailChanged ||
    markVerified;
  if (!known) {
    if (!email || !confirmed || isGeneratedLoginEmail(email))
      throw new OAuthRefusedError("email-unverified");
    if (emailInUse(current, email)) throw new OAuthRefusedError("account-exists");
  }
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
          // Re-check inside the write: another request may have taken it.
          if (emailInUse(s, email)) throw new OAuthRefusedError("account-exists");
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
        const mapping = s.customerAuth.find((a) => a.customerId === owner.id);
        if (!mapping) {
          if (emailInUse(s, email, owner.id))
            throw new OAuthRefusedError("account-exists");
          s.customerAuth.push({
            id: randomUUID(),
            customerId: owner.id,
            loginEmail: email,
            recoveryEmail: email,
            passwordHash: null,
            createdAt: now,
            ...(confirmed ? { emailVerifiedAt: now } : {}),
          } as CustomerAuthRecord);
        } else {
          const record = mapping as CustomerAuthRecord;
          if (
            confirmed &&
            email &&
            !isGeneratedLoginEmail(email) &&
            isGeneratedLoginEmail(mapping.loginEmail)
          ) {
            if (emailInUse(s, email, owner.id))
              throw new OAuthRefusedError("account-exists");
            mapping.loginEmail = email;
            mapping.recoveryEmail = email;
            record.emailVerifiedAt = now;
          } else if (
            confirmed &&
            sameEmail(mapping.recoveryEmail, email) &&
            !record.emailVerifiedAt
          )
            record.emailVerifiedAt = now;
        }
        return owner;
      });
  await setSessionHints();
  await claimGuestOrders(profile);
  return profile;
}
const ORDER_CLEANUP_COOKIES = ["yl-order-", "yl-request-"];
/**
 * Signs the customer out. Default scope is this device only; `all` ends every
 * session ("Sign out of all devices"). Also forgets guest order links, the
 * pending redirect and the recovery grace on this browser.
 */
export async function logoutCustomer(all = false) {
  const jar = await cookies();
  if (isDemo()) {
    if (all) {
      const me = await currentCustomer();
      if (me)
        await mutateState((s) => {
          const p = s.customerProfiles.find((x) => x.id === me.id);
          if (p) p.sessionVersion++;
        });
    }
    jar.delete("yl-customer");
  } else {
    const { error } = await (
      await authClient()
    ).auth.signOut({ scope: all ? "global" : "local" });
    if (error) {
      logAuthFailure("sign-out", error);
      throw new Error("Could not sign out. Check your connection and try again.");
    }
  }
  for (const cookie of jar.getAll())
    if (
      ORDER_CLEANUP_COOKIES.some((prefix) => cookie.name.startsWith(prefix)) ||
      cookie.name === "yl-auth-next" ||
      cookie.name === RECOVERY_COOKIE ||
      cookie.name === SIGNED_IN_COOKIE
    )
      jar.delete(cookie.name);
}
/** Marks a recovery-link session so the next password change needs no old password. */
export async function grantRecovery(profile: CustomerProfile) {
  (await cookies()).set(
    RECOVERY_COOKIE,
    createRecoveryToken(profile.authUserId, sign),
    {
      httpOnly: true,
      sameSite: "strict",
      secure: secureCookies() || !isDemo(),
      path: "/",
      maxAge: 1800,
    },
  );
}
/** Whether this browser holds a valid, unexpired recovery grant for the customer. */
export async function hasRecoveryGrant(profile: CustomerProfile) {
  return verifyRecoveryToken(
    (await cookies()).get(RECOVERY_COOKIE)?.value,
    profile.authUserId,
    sign,
  );
}
export async function changeCustomerPassword(
  profile: CustomerProfile,
  oldPassword: string,
  newPassword: string,
) {
  const s = await readOperationalState(),
    mapping = s.customerAuth.find((a) => a.customerId === profile.id);
  if (!mapping) throw new Error("Account sign-in information is unavailable");
  assertPasswordAllowed(newPassword, {
    username: profile.username,
    email: isGeneratedLoginEmail(mapping.recoveryEmail)
      ? ""
      : mapping.recoveryEmail,
  });
  if (isDemo()) {
    if (
      !mapping.passwordHash ||
      !checkLocalPassword(oldPassword, mapping.passwordHash)
    )
      throw new InvalidCredentialsError(
        "Current password is incorrect",
        "currentPassword",
      );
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
    if (!(await hasRecoveryGrant(profile))) {
      const { error } = await client.auth.signInWithPassword({
        email: mapping.loginEmail,
        password: oldPassword,
      });
      if (error) {
        if (classifyAuthFailure(error) === "unavailable")
          throw new Error(GENERIC_ACCOUNT_FAILURE);
        throw new InvalidCredentialsError(
          "Current password is incorrect",
          "currentPassword",
        );
      }
    }
    const { error } = await client.auth.updateUser({ password: newPassword });
    if (error) {
      logAuthFailure("password change", error);
      if (error.code === "same_password")
        throw new FieldError(
          "password",
          "Choose a different password from your current one",
        );
      throw failure(error, "password change");
    }
    (await cookies()).delete(RECOVERY_COOKIE);
    await client.auth.signOut({ scope: "others" });
  }
}
export type AccountEmailStatus = {
  /** Verified email on the account, or "" for username-only accounts. */
  email: string;
  /** An address waiting for its verification link, if any. */
  pending: string;
  demo: boolean;
};
/** What the Security page shows in its "Email" section. */
export async function accountEmailStatus(
  profile: CustomerProfile,
): Promise<AccountEmailStatus> {
  const mapping = (await readOperationalState()).customerAuth.find(
    (a) => a.customerId === profile.id,
  );
  const email =
    mapping && mapping.recoveryEmail && !isGeneratedLoginEmail(mapping.recoveryEmail)
      ? mapping.recoveryEmail
      : "";
  let pending = "";
  if (!isDemo()) {
    const { data } = await (await authClient()).auth.getUser();
    pending = (data.user?.new_email ?? "").toLowerCase();
  }
  return { email, pending, demo: isDemo() };
}
/**
 * Attaches an email to a username-only account. Supabase sends the
 * verification link; the generated login keeps working until it is verified
 * (the login address only changes once the link is confirmed).
 */
export async function addAccountEmail(
  profile: CustomerProfile,
  rawEmail: string,
) {
  const email = rawEmail.trim().toLowerCase();
  if (
    !email ||
    email.length > 254 ||
    !z.email().safeParse(email).success ||
    isGeneratedLoginEmail(email)
  )
    throw new FieldError("email", "Enter a valid email address");
  const state = await readOperationalState(),
    mapping = state.customerAuth.find((a) => a.customerId === profile.id);
  if (!mapping) throw new Error("Account sign-in information is unavailable");
  if (mapping.recoveryEmail && !isGeneratedLoginEmail(mapping.recoveryEmail))
    throw new Error("This account already has an email address");
  if (emailInUse(state, email, profile.id))
    throw new FieldError(
      "email",
      "That email address can't be added. Try a different one.",
    );
  if (isDemo()) {
    await mutateState((s) => {
      const m = s.customerAuth.find((a) => a.id === mapping.id);
      if (!m) return;
      m.loginEmail = email;
      m.recoveryEmail = email;
      (m as CustomerAuthRecord).emailVerifiedAt = new Date().toISOString();
    });
    return {
      message:
        "Email saved. Demo mode skips verification; a live store sends a verification link.",
      verified: true,
    };
  }
  await rememberAuthRedirect("/account/security?email=verified", 86400);
  const { error } = await (
    await authClient()
  ).auth.updateUser(
    { email },
    { emailRedirectTo: verificationRedirect() },
  );
  if (error) {
    if (classifyAuthFailure(error) === "exists")
      throw new FieldError(
        "email",
        "That email address can't be added. Try a different one.",
      );
    throw failure(error, "add email");
  }
  return {
    message: `We sent a verification link to ${email}. Your username and password keep working until you verify it.`,
    verified: false,
  };
}
/** Re-sends the verification link for a pending email change. */
export async function resendAccountEmail() {
  if (isDemo()) throw new Error("There is no pending email to verify");
  const client = await authClient();
  const { data } = await client.auth.getUser();
  const pending = data.user?.new_email;
  if (!pending) throw new Error("There is no pending email to verify");
  const { error } = await client.auth.resend({
    type: "email_change",
    email: pending,
    options: { emailRedirectTo: verificationRedirect() },
  });
  if (error) throw failure(error, "resend email change");
  return {
    message: `We sent a new verification link to ${pending}.`,
    verified: false,
  };
}
