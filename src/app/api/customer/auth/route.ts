import { cookies } from "next/headers";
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
} from "@/server/customer-auth";
import { apiError, readJson } from "@/server/http";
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
          "password",
        ]),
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
    if (input.username)
      await consumeRateLimit(
        `customer-auth-user:${input.username.toLowerCase()}`,
        8,
        900000,
      );
    const next = safeNext(input.next);
    if (input.action === "logout") {
      await logoutCustomer();
      return Response.json({ next: "/" });
    }
    if (input.action === "signup") {
      const result = await registerCustomer({
        username: input.username || "",
        password: input.password || "",
        email: input.email,
      });
      return Response.json({ ...result, next });
    }
    if (input.action === "login") {
      await loginCustomer({
        username: input.username || "",
        password: input.password || "",
      });
      return Response.json({ next });
    }
    if (input.action === "password") {
      await changeCustomerPassword(
        await requireCustomer(),
        input.currentPassword || "",
        input.password || "",
      );
      return Response.json({ ok: true });
    }
    if (input.action === "google") {
      if (!(await readOperationalState()).settings.customerGoogleEnabled)
        throw new Error(
          "Google sign-in is not enabled. Use your YeneLoot username and password.",
        );
      if (isDemo())
        throw new Error(
          "Google sign-in requires a configured Supabase project",
        );
      (await cookies()).set("yl-auth-next", next, {
        httpOnly: true,
        sameSite: "lax",
        secure: true,
        path: "/",
        maxAge: 600,
      });
      const { data, error } = await (
        await authClient()
      ).auth.signInWithOAuth({
        provider: "google",
        options: {
          redirectTo: `${process.env.APP_URL}/auth/callback`,
          skipBrowserRedirect: true,
        },
      });
      if (error || !data.url)
        throw new Error("Google sign-in is not available right now");
      return Response.json({ url: data.url });
    }
    if (input.action === "recover") {
      if (!isDemo()) {
        const s = await readOperationalState(),
          p = s.customerProfiles.find(
            (p) => p.username === input.username?.trim().toLowerCase(),
          ),
          mapping = s.customerAuth.find((a) => a.customerId === p?.id);
        if (mapping?.recoveryEmail)
          await (
            await authClient()
          ).auth.resetPasswordForEmail(mapping.recoveryEmail, {
            redirectTo: `${process.env.APP_URL}/auth/callback?flow=recovery`,
          });
      }
      return Response.json({
        message:
          "If this account has a verified recovery email, a reset link will arrive shortly. Accounts created without email cannot use email recovery.",
      });
    }
  } catch (error) {
    return apiError(error);
  }
}
