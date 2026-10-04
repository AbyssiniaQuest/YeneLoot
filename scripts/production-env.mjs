export function validateProductionEnv(env) {
  const errors = [];
  for (const name of [
    "APP_URL",
    "NEXT_PUBLIC_SUPABASE_URL",
    "NEXT_PUBLIC_SUPABASE_ANON_KEY",
    "SUPABASE_SERVICE_ROLE_KEY",
    "SESSION_SECRET",
    "DELIVERY_ENCRYPTION_KEY",
    "EPIC_CREDENTIAL_KEY",
    "PAYMENT_WORKER_SECRET",
  ])
    if (!env[name]?.trim()) errors.push(`${name} is required`);
  if (env.DEMO_MODE === "true")
    errors.push("DEMO_MODE must be false in production");
  for (const name of [
    "APP_URL",
    "NEXT_PUBLIC_SUPABASE_URL",
    "PAYMENT_VERIFICATION_URL",
  ]) {
    if (!env[name]) continue;
    try {
      const url = new URL(env[name]);
      if (url.protocol !== "https:" || url.username || url.password)
        throw new Error();
    } catch {
      errors.push(`${name} must be an HTTPS URL without embedded credentials`);
    }
  }
  for (const name of ["SESSION_SECRET", "PAYMENT_WORKER_SECRET"])
    if (env[name] && env[name].length < 32)
      errors.push(`${name} must have at least 32 characters`);
  if (
    env.DELIVERY_ENCRYPTION_KEY &&
    (Buffer.from(env.DELIVERY_ENCRYPTION_KEY, "base64").length !== 32 ||
      Buffer.from(env.DELIVERY_ENCRYPTION_KEY, "base64").toString("base64") !==
        env.DELIVERY_ENCRYPTION_KEY)
  )
    errors.push(
      "DELIVERY_ENCRYPTION_KEY must encode exactly 32 random bytes in base64",
    );
  // Epic bot credentials are encrypted with this key: 32 bytes, base64 or hex.
  if (env.EPIC_CREDENTIAL_KEY) {
    const key = env.EPIC_CREDENTIAL_KEY.trim();
    const bytes = /^[0-9a-fA-F]{64}$/.test(key)
      ? 32
      : Buffer.from(key, "base64").length;
    if (bytes !== 32)
      errors.push(
        "EPIC_CREDENTIAL_KEY must encode exactly 32 random bytes in base64 (or 64 hex characters)",
      );
    if (
      env.DELIVERY_ENCRYPTION_KEY &&
      key === env.DELIVERY_ENCRYPTION_KEY.trim()
    )
      errors.push(
        "EPIC_CREDENTIAL_KEY must differ from DELIVERY_ENCRYPTION_KEY",
      );
  }
  // The anon key ships to every browser; it must never be a privileged key.
  const anon = env.NEXT_PUBLIC_SUPABASE_ANON_KEY?.trim();
  if (anon) {
    let privileged =
      anon.startsWith("sb_secret_") ||
      (env.SUPABASE_SERVICE_ROLE_KEY &&
        anon === env.SUPABASE_SERVICE_ROLE_KEY.trim());
    const parts = anon.split(".");
    if (parts.length === 3)
      try {
        const claims = JSON.parse(
          Buffer.from(parts[1], "base64url").toString("utf8"),
        );
        if (claims?.role === "service_role") privileged = true;
      } catch {
        /* not a decodable JWT: judged by prefix and equality only */
      }
    if (privileged)
      errors.push(
        "NEXT_PUBLIC_SUPABASE_ANON_KEY is a service-role/secret key; use the public anon or publishable key",
      );
  }
  if (!!env.PAYMENT_VERIFICATION_URL !== !!env.PAYMENT_VERIFICATION_API_KEY)
    errors.push(
      "Configure both payment adapter URL and API key, or neither for manual review",
    );
  if (env.EPIC_PROVIDER === "mock" || env.FORTNITE_PROVIDER === "mock")
    errors.push("Mock providers are for private tests only");
  return errors;
}

/**
 * Problems that should be fixed but must not block a deploy (the site works
 * without them until the feature is used).
 */
export function productionEnvWarnings(env) {
  const warnings = [];
  for (const name of ["VERIFY_ET_API_KEY", "VERIFY_ET_WEBHOOK_SECRET"])
    if (!env[name]?.trim())
      warnings.push(
        `${name} is not set: a Verify.ET payment method cannot verify payments until it is`,
      );
  return warnings;
}
