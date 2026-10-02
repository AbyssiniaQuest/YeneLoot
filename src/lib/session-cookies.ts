// Shared cookie policy for customer and Supabase sessions. Imported by the
// proxy and by server code, so it must stay free of server-only imports.
export const SESSION_MAX_AGE_SECONDS = 30 * 24 * 60 * 60;

/** Secure cookies whenever the deployed origin is HTTPS in production. */
export function secureCookies() {
  return (
    process.env.NODE_ENV === "production" &&
    (process.env.APP_URL ?? "").startsWith("https://")
  );
}

/** Persistent, HTTP-only cookie options for YeneLoot-owned session cookies. */
export function persistentCookieOptions(maxAge = SESSION_MAX_AGE_SECONDS) {
  return {
    httpOnly: true,
    sameSite: "lax" as const,
    secure: secureCookies(),
    path: "/",
    maxAge,
  };
}

/**
 * Supabase Auth session cookies. These stay readable by the browser because
 * the customer chat and notification Realtime clients authenticate from them;
 * every server-side read still verifies the user with Supabase Auth.
 */
export function supabaseCookieOptions() {
  return {
    sameSite: "lax" as const,
    secure: secureCookies(),
    path: "/",
    maxAge: SESSION_MAX_AGE_SECONDS,
  };
}
