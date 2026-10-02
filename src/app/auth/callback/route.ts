import { NextResponse } from "next/server";
import { cookies } from "next/headers";
import { authClient, sign } from "@/server/auth";
import { completeOAuthProfile, safeNext } from "@/server/customer-auth";
export async function GET(request: Request) {
  const url = new URL(request.url),
    origin = process.env.APP_URL || url.origin;
  try {
    const code = url.searchParams.get("code");
    if (!code) throw new Error("Missing authentication code");
    const { error } = await (
      await authClient()
    ).auth.exchangeCodeForSession(code);
    if (error) throw error;
    const profile = await completeOAuthProfile(),
      jar = await cookies();
    const next = safeNext(jar.get("yl-auth-next")?.value);
    jar.delete("yl-auth-next");
    if (url.searchParams.get("flow") === "recovery") {
      jar.set(
        "yl-recovery",
        sign(
          `recovery:${profile.authUserId}:${Math.floor(Date.now() / 3600000)}`,
        ),
        {
          httpOnly: true,
          sameSite: "strict",
          secure: true,
          path: "/",
          maxAge: 1800,
        },
      );
      return NextResponse.redirect(
        new URL("/account/security?recovery=1", origin),
      );
    }
    return NextResponse.redirect(
      new URL(
        profile.usernamePending
          ? `/account/profile?next=${encodeURIComponent(next)}`
          : next,
        origin,
      ),
    );
  } catch {
    return NextResponse.redirect(
      new URL(
        "/account/login?error=Sign-in%20could%20not%20be%20completed.%20Please%20try%20again.",
        origin,
      ),
    );
  }
}
