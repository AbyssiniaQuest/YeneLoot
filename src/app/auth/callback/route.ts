import { NextResponse } from "next/server";
import { cookies } from "next/headers";
import type { EmailOtpType } from "@supabase/supabase-js";
import { authClient } from "@/server/auth";
import {
  OAuthRefusedError,
  completeOAuthProfile,
  grantRecovery,
  resolveAuthDestination,
  safeNext,
} from "@/server/customer-auth";
const OTP_TYPES = new Set<EmailOtpType>([
  "signup",
  "email",
  "recovery",
  "invite",
  "magiclink",
  "email_change",
]);
function loginRedirect(origin: string, notice: string) {
  return NextResponse.redirect(
    new URL(`/account/login?notice=${notice}`, origin),
  );
}
export async function GET(request: Request) {
  const url = new URL(request.url),
    origin = process.env.APP_URL || url.origin,
    params = url.searchParams;
  // Supabase reports expired or reused email links as query parameters.
  const linkError = params.get("error_code") || params.get("error");
  if (linkError)
    return loginRedirect(
      origin,
      /expired|otp/i.test(linkError) ? "link-expired" : "signin-failed",
    );
  const code = params.get("code"),
    tokenHash = params.get("token_hash"),
    otpType = params.get("type") as EmailOtpType | null;
  let recovery = params.get("flow") === "recovery" || otpType === "recovery";
  try {
    const client = await authClient();
    if (code) {
      const { error } = await client.auth.exchangeCodeForSession(code);
      if (error) {
        // A verification link opened in another browser has no PKCE verifier,
        // but Supabase has already confirmed the email address by this point.
        const hasVerifier = (await cookies())
          .getAll()
          .some((c) => c.name.endsWith("-code-verifier"));
        return loginRedirect(
          origin,
          recovery || hasVerifier ? "signin-failed" : "verified",
        );
      }
    } else if (tokenHash && otpType && OTP_TYPES.has(otpType)) {
      const { error } = await client.auth.verifyOtp({
        token_hash: tokenHash,
        type: otpType,
      });
      if (error) return loginRedirect(origin, "link-expired");
      recovery = otpType === "recovery";
    } else throw new Error("Missing authentication code");
    const profile = await completeOAuthProfile(),
      jar = await cookies();
    const next = safeNext(jar.get("yl-auth-next")?.value);
    jar.delete("yl-auth-next");
    if (recovery) {
      await grantRecovery(profile);
      return NextResponse.redirect(
        new URL("/account/security?recovery=1", origin),
      );
    }
    // completeOAuthProfile() has already claimed guest orders. If the order in
    // `next` still is not on this account, show the orders list with a notice
    // rather than a 404 payment page.
    return NextResponse.redirect(
      new URL(await resolveAuthDestination(next, profile), origin),
    );
  } catch (error) {
    if (error instanceof OAuthRefusedError) {
      // Do not leave a half-finished session behind a refused sign-in.
      try {
        await (await authClient()).auth.signOut({ scope: "local" });
      } catch {}
      return loginRedirect(origin, error.notice);
    }
    return loginRedirect(origin, "signin-failed");
  }
}
