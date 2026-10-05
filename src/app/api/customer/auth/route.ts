import { z } from "zod";
import { assertOrigin, authClient, sign } from "@/server/auth";
import { isDemo, readOperationalState } from "@/server/repository";
import {
  registerCustomer,
  loginCustomer,
  logoutCustomer,
  safeNext,
  requireCustomer,
  currentCustomer,
  resolveAuthDestination,
  changeCustomerPassword,
  rememberAuthRedirect,
  resendVerificationEmail,
  sendRecoveryEmail,
  changeSignupEmail,
  addAccountEmail,
  resendAccountEmail,
  EmailNotVerifiedError,
  InvalidCredentialsError,
} from "@/server/customer-auth";
import { apiError, readJson } from "@/server/http";
import { clientIp } from "@/server/client-ip";
import {
  assertNotLocked,
  recordHits,
  takeHits,
  type Bucket,
} from "@/server/auth-throttle";
import { FieldError } from "@/lib/app-errors";
import { ACCOUNT_UNAVAILABLE, NEUTRAL_EMAIL_SENT } from "@/lib/auth-errors";
const noStore = { "Cache-Control": "no-store" };
const MINUTE = 60_000,
  FIFTEEN_MINUTES = 15 * MINUTE,
  HOUR = 60 * MINUTE;
// Hashed so usernames, emails and IP addresses are never stored as limiter keys.
const key = (name: string, value: string) =>
  `customer-auth-${name}:${sign(value.trim().toLowerCase())}`;
// Only FAILED sign-in attempts count. Thresholds are generous for the IP
// bucket because mobile carriers put many customers behind one address.
const failedIp = (ip: string): Bucket => ({
  key: key("fail-ip", ip),
  limit: 60,
  windowMs: FIFTEEN_MINUTES,
});
const failedAccount = (identifier: string): Bucket[] => [
  { key: key("fail-user", identifier), limit: 8, windowMs: FIFTEEN_MINUTES },
  // The longer window is the "progressive" step: keep failing and the wait grows.
  { key: key("fail-user-hour", identifier), limit: 20, windowMs: HOUR },
];
export async function POST(request: Request) {
  try {
    assertOrigin(request);
    const input = z
      .object({
        action: z.enum([
          "signup",
          "login",
          "logout",
          "google",
          "recover",
          "resend",
          "password",
          "change-signup-email",
          "add-email",
          "resend-email",
          "status",
        ]),
        // Email or username for login/recovery/resend; a username for sign-up.
        identifier: z.string().max(254).optional(),
        username: z.string().max(24).optional(),
        password: z.string().max(128).optional(),
        currentPassword: z.string().max(128).optional(),
        email: z.string().max(254).optional(),
        newEmail: z.string().max(254).optional(),
        noEmail: z.boolean().optional(),
        all: z.boolean().optional(),
        next: z.string().max(500).optional(),
      })
      .strict()
      .parse(await readJson(request));
    // Limits are applied per action, after the body is validated, and only
    // failures count for sign-in. Logout and successful requests never do.
    const ip = clientIp(request),
      identifier = (input.identifier ?? input.username ?? "")
        .trim()
        .toLowerCase(),
      next = safeNext(input.next);
    if (input.action === "logout") {
      await logoutCustomer(input.all === true);
      return Response.json({ next: "/" }, { headers: noStore });
    }
    if (input.action === "signup") {
      const email = (input.email ?? "").trim().toLowerCase();
      const guards: Bucket[] = [
        // Account creation per address, generous enough for a shared network.
        { key: key("signup-ip", ip), limit: 40, windowMs: HOUR },
        failedIp(ip),
      ];
      const emailBucket: Bucket | null = email
        ? { key: key("signup-email", email), limit: 5, windowMs: FIFTEEN_MINUTES }
        : null;
      await assertNotLocked(emailBucket ? [...guards, emailBucket] : guards);
      let result;
      try {
        result = await registerCustomer({
          username: input.username,
          password: input.password || "",
          email: input.email,
          noEmail: input.noEmail,
        });
      } catch (error) {
        // Probing which addresses exist is a failed attempt.
        if (error instanceof Error && error.message === ACCOUNT_UNAVAILABLE)
          await recordHits([failedIp(ip)]);
        throw error;
      }
      // Count the sign-up, and the email it sent, only once they happened.
      await recordHits([
        guards[0],
        ...(emailBucket && result.needsConfirmation ? [emailBucket] : []),
      ]);
      // Return to the reserved order after the verification link is opened.
      if (result.needsConfirmation) await rememberAuthRedirect(next, 86400);
      return Response.json({ ...result, next }, { headers: noStore });
    }
    if (input.action === "login") {
      const buckets = identifier
        ? [failedIp(ip), ...failedAccount(identifier)]
        : [failedIp(ip)];
      await assertNotLocked(buckets);
      try {
        await loginCustomer({ identifier, password: input.password || "" });
      } catch (error) {
        if (error instanceof EmailNotVerifiedError)
          return Response.json(
            { error: error.message, code: error.code },
            { status: 403, headers: noStore },
          );
        if (error instanceof InvalidCredentialsError)
          await recordHits(buckets);
        throw error;
      }
      return Response.json({ next }, { headers: noStore });
    }
    // The "Check your inbox" screen asks this while it waits: once the email
    // link has been opened in this browser the customer is signed in, and the
    // screen carries on to where they were. No session means no lookup at all.
    if (input.action === "status") {
      const customer = await currentCustomer();
      return Response.json(
        {
          next: customer ? await resolveAuthDestination(next, customer) : null,
        },
        { headers: noStore },
      );
    }
    if (input.action === "resend") {
      // Remember where the customer was, so a sign-in that stopped at "email
      // not verified" also continues there once the new link is opened.
      await rememberAuthRedirect(next, 86400);
      await takeHits([
        {
          key: key("resend", identifier || ip),
          limit: 3,
          windowMs: FIFTEEN_MINUTES,
        },
      ]);
      try {
        await resendVerificationEmail(identifier);
      } catch (error) {
        // Already logged without secrets. Same reply either way: never reveal
        // whether an account exists.
        console.error(
          "[customer-auth] verification email not sent",
          error instanceof Error ? error.message : "unknown",
        );
      }
      return Response.json({ message: NEUTRAL_EMAIL_SENT }, { headers: noStore });
    }
    if (input.action === "password") {
      const customer = await requireCustomer();
      const bucket: Bucket = {
        key: key("fail-password", customer.id),
        limit: 8,
        windowMs: FIFTEEN_MINUTES,
      };
      await assertNotLocked([bucket]);
      try {
        await changeCustomerPassword(
          customer,
          input.currentPassword || "",
          input.password || "",
        );
      } catch (error) {
        if (error instanceof InvalidCredentialsError)
          await recordHits([bucket]);
        throw error;
      }
      return Response.json({ ok: true }, { headers: noStore });
    }
    if (input.action === "google") {
      if (!(await readOperationalState()).settings.customerGoogleEnabled)
        throw new Error(
          "Google sign-in is not enabled. Use your email or username and password.",
        );
      if (isDemo())
        throw new Error("Google sign-in is not available in demo mode");
      await rememberAuthRedirect(next);
      const { data, error } = await (
        await authClient()
      ).auth.signInWithOAuth({
        provider: "google",
        options: {
          redirectTo: `${process.env.APP_URL}/auth/callback`,
          skipBrowserRedirect: true,
          queryParams: { prompt: "select_account" },
        },
      });
      if (error || !data.url)
        throw new Error("Google sign-in is not available right now");
      return Response.json({ url: data.url }, { headers: noStore });
    }
    if (input.action === "recover") {
      if (!identifier)
        throw new FieldError("identifier", "Enter your email or username");
      // Recovery sends email, so every request counts: 3 per hour per account.
      await takeHits([
        { key: key("recover", identifier), limit: 3, windowMs: HOUR },
        { key: key("recover-ip", ip), limit: 30, windowMs: HOUR },
      ]);
      try {
        await sendRecoveryEmail(identifier);
      } catch (error) {
        // Logged already. The reply stays the same so it cannot be used to
        // find out which accounts exist, and it does not claim a link was sent.
        console.error(
          "[customer-auth] recovery email not sent",
          error instanceof Error ? error.message : "unknown",
        );
      }
      return Response.json({ message: NEUTRAL_EMAIL_SENT }, { headers: noStore });
    }
    if (input.action === "change-signup-email") {
      const current = (input.email ?? "").trim().toLowerCase();
      const buckets = [failedIp(ip), ...failedAccount(current || ip)];
      await assertNotLocked(buckets);
      const newEmail = (input.newEmail ?? "").trim().toLowerCase();
      if (!newEmail)
        throw new FieldError("email", "Enter the correct email address");
      let result;
      try {
        result = await changeSignupEmail({
          currentEmail: current,
          newEmail,
          password: input.password || "",
        });
      } catch (error) {
        if (error instanceof InvalidCredentialsError)
          await recordHits(buckets);
        throw error;
      }
      await recordHits([
        { key: key("signup-email", newEmail), limit: 5, windowMs: FIFTEEN_MINUTES },
      ]);
      await rememberAuthRedirect(next, 86400);
      return Response.json({ ...result, next }, { headers: noStore });
    }
    if (input.action === "add-email" || input.action === "resend-email") {
      const customer = await requireCustomer();
      await takeHits([
        { key: key("account-email", customer.id), limit: 5, windowMs: HOUR },
      ]);
      const result =
        input.action === "add-email"
          ? await addAccountEmail(customer, input.email || "")
          : await resendAccountEmail();
      return Response.json(result, { headers: noStore });
    }
    throw new Error("Unsupported action");
  } catch (error) {
    return apiError(error);
  }
}
