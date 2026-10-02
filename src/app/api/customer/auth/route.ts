import { z } from "zod";
import { assertOrigin, authClient, sign } from "@/server/auth";
import { consumeRateLimit, isDemo, readOperationalState } from "@/server/repository";
import {
  registerCustomer,
  loginCustomer,
  logoutCustomer,
  safeNext,
  requireCustomer,
  changeCustomerPassword,
  rememberAuthRedirect,
  resendVerificationEmail,
  recoveryEmailFor,
  EmailNotVerifiedError,
} from "@/server/customer-auth";
import { apiError, readJson } from "@/server/http";
const noStore = { "Cache-Control": "no-store" };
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
        ]),
        // Username for sign-up; username or email for login/recovery/resend.
        identifier: z.string().max(254).optional(),
        username: z.string().max(24).optional(),
        password: z.string().max(128).optional(),
        currentPassword: z.string().max(128).optional(),
        email: z.string().max(254).optional(),
        next: z.string().max(500).optional(),
      })
      .strict()
      .parse(await readJson(request));
    const ip =
      request.headers.get("x-forwarded-for")?.split(",")[0]?.trim() || "local";
    await consumeRateLimit(`customer-auth-ip:${sign(ip)}`, 20, 900000);
    const identifier = (input.identifier ?? input.username ?? "")
      .trim()
      .toLowerCase();
    // Hashed so usernames and email addresses are never stored as limiter keys.
    if (identifier)
      await consumeRateLimit(
        `customer-auth-user:${sign(identifier)}`,
        8,
        900000,
      );
    if (input.email && input.action === "signup")
      await consumeRateLimit(
        `customer-auth-email:${sign(input.email.trim().toLowerCase())}`,
        5,
        900000,
      );
    const next = safeNext(input.next);
    if (input.action === "logout") {
      await logoutCustomer();
      return Response.json({ next: "/" }, { headers: noStore });
    }
    if (input.action === "signup") {
      const result = await registerCustomer({
        username: input.username || "",
        password: input.password || "",
        email: input.email,
      });
      // Return to the reserved order after the verification link is opened.
      if (result.needsConfirmation) await rememberAuthRedirect(next, 86400);
      return Response.json({ ...result, next }, { headers: noStore });
    }
    if (input.action === "login") {
      try {
        await loginCustomer({ identifier, password: input.password || "" });
      } catch (error) {
        if (error instanceof EmailNotVerifiedError)
          return Response.json(
            { error: error.message, code: error.code },
            { status: 403, headers: noStore },
          );
        throw error;
      }
      return Response.json({ next }, { headers: noStore });
    }
    if (input.action === "resend") {
      await consumeRateLimit(
        `customer-auth-resend:${sign(identifier || ip)}`,
        3,
        900000,
      );
      try {
        await resendVerificationEmail(identifier);
      } catch {
        /* Same response either way: never reveal whether an account exists. */
      }
      return Response.json(
        {
          message:
            "If that account is waiting for verification, a new link is on its way. Check your inbox and spam folder.",
        },
        { headers: noStore },
      );
    }
    if (input.action === "password") {
      await changeCustomerPassword(
        await requireCustomer(),
        input.currentPassword || "",
        input.password || "",
      );
      return Response.json({ ok: true }, { headers: noStore });
    }
    if (input.action === "google") {
      if (!(await readOperationalState()).settings.customerGoogleEnabled)
        throw new Error(
          "Google sign-in is not enabled. Use your YeneLoot username or email and password.",
        );
      if (isDemo())
        throw new Error(
          "Google sign-in requires a configured Supabase project",
        );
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
      if (!isDemo()) {
        const email = await recoveryEmailFor(identifier);
        if (email)
          await (
            await authClient()
          ).auth.resetPasswordForEmail(email, {
            redirectTo: `${process.env.APP_URL}/auth/callback?flow=recovery`,
          });
      }
      return Response.json(
        {
          message:
            "If this account has a verified recovery email, a reset link will arrive shortly. Accounts created without email cannot use email recovery.",
        },
        { headers: noStore },
      );
    }
    throw new Error("Unsupported action");
  } catch (error) {
    return apiError(error);
  }
}
