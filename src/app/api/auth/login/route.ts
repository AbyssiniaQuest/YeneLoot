import { z } from "zod";
import { cookies } from "next/headers";
import {
  assertOrigin,
  authClient,
  localCredentials,
  sameSecret,
  sign,
} from "@/server/auth";
import {
  consumeRateLimit,
  isDemo,
  peekRateLimits,
  readOperationalState,
} from "@/server/repository";
import { clientIp } from "@/server/client-ip";
import { apiError, readJson } from "@/server/http";
import {
  hashKey,
  limitRequest,
  rateLimitResponse,
  waitText,
} from "@/server/route-limits";
import {
  ACCOUNT_WINDOW_MS,
  IP_WINDOW_MS,
  KNOWN_ADDRESS_MS,
  PAIR_WINDOW_MS,
  lockedForSeconds,
  type LoginKeys,
} from "@/server/login-limits";

const noStore = { "Cache-Control": "no-store" };
const INVALID = "Invalid email or password";

export async function POST(request: Request) {
  try {
    assertOrigin(request);
    const input = z
      .object({ email: z.email(), password: z.string().min(1).max(200) })
      .strict()
      .parse(await readJson(request));
    const account = hashKey(input.email.trim()),
      ip = hashKey(clientIp(request)),
      keys: LoginKeys = {
        pair: `login-fail:pair:${account}:${ip}`,
        ip: `login-fail:ip:${ip}`,
        account: `login-fail:account:${account}`,
        known: `login-ok:${account}:${ip}`,
      };
    // A cap on attempts of any kind, so parallel guesses cannot all slip
    // through before the failure counters below catch up.
    await limitRequest(request, { key: "login", perIp: [60, 60] });
    const wait = lockedForSeconds(
      await peekRateLimits(Object.values(keys)),
      keys,
    );
    if (wait > 0)
      return Response.json(
        {
          error: `Too many failed sign-in attempts. Please try again in ${waitText(wait)}.`,
        },
        { status: 429, headers: { ...noStore, "Retry-After": String(wait) } },
      );
    try {
      if (isDemo()) {
        const credentials = localCredentials();
        if (
          !sameSecret(input.email, credentials.email) ||
          !sameSecret(
            input.password,
            process.env.DEV_ADMIN_PASSWORD || credentials.password,
          )
        )
          throw new Error(INVALID);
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
        if (error || !data.user) throw new Error(INVALID);
        if (
          !(await readOperationalState()).staff.some(
            (s) => s.id === data.user.id && s.isActive,
          )
        ) {
          await client.auth.signOut();
          // The same answer as a wrong password: a customer account must not
          // learn that its password was right.
          throw new Error(INVALID);
        }
      }
    } catch (error) {
      if (error instanceof Error && error.message === INVALID)
        await recordFailure(keys);
      throw error;
    }
    // Remember this address for the account, so the all-addresses cap never
    // applies to it. Best effort: a failure here must not break the sign-in.
    await consumeRateLimit(keys.known, 1_000_000, KNOWN_ADDRESS_MS).catch(
      () => {},
    );
    return Response.json({ ok: true }, { headers: noStore });
  } catch (error) {
    return rateLimitResponse(error) ?? apiError(error);
  }
}

async function recordFailure(keys: LoginKeys) {
  // The caps are enforced from the counters (peekRateLimits), so these calls
  // use a limit that can never trip; they only count.
  for (const [key, windowMs] of [
    [keys.pair, PAIR_WINDOW_MS],
    [keys.ip, IP_WINDOW_MS],
    [keys.account, ACCOUNT_WINDOW_MS],
  ] as const)
    await consumeRateLimit(key, 1_000_000, windowMs).catch(() => {});
}
