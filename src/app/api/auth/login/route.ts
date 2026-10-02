import { z } from "zod";
import { cookies } from "next/headers";
import {
  assertOrigin,
  authClient,
  localCredentials,
  sameSecret,
  sign,
} from "@/server/auth";
import { consumeRateLimit, isDemo, readOperationalState } from "@/server/repository";
import { apiError, readJson } from "@/server/http";
export async function POST(request: Request) {
  try {
    assertOrigin(request);
    const input = z
      .object({ email: z.email(), password: z.string().min(1).max(200) })
      .strict()
      .parse(await readJson(request));
    await consumeRateLimit(`login:${input.email.toLowerCase()}`, 10, 900000);
    if (isDemo()) {
      const credentials = localCredentials();
      if (
        !sameSecret(input.email, credentials.email) ||
        !sameSecret(
          input.password,
          process.env.DEV_ADMIN_PASSWORD || credentials.password,
        )
      )
        throw new Error("Invalid email or password");
      const payload = Buffer.from(
        JSON.stringify({ id: "dev-admin", expires: Date.now() + 8 * 3600000 }),
      ).toString("base64url");
      (await cookies()).set("yl-admin", `${payload}.${sign(payload)}`, {
        httpOnly: true,
        sameSite: "strict",
        secure: false,
        path: "/",
        maxAge: 8 * 3600,
      });
    } else {
      const client = await authClient();
      const { data, error } = await client.auth.signInWithPassword(input);
      if (error || !data.user) throw new Error("Invalid email or password");
      if (
        !(await readOperationalState()).staff.some(
          (s) => s.id === data.user.id && s.isActive,
        )
      ) {
        await client.auth.signOut();
        throw new Error("Unauthorized");
      }
    }
    return Response.json({ ok: true });
  } catch (error) {
    return apiError(error);
  }
}
