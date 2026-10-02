export function validateProductionEnv(env) {
  const errors = [];
  for (const name of [
    "APP_URL",
    "NEXT_PUBLIC_SUPABASE_URL",
    "NEXT_PUBLIC_SUPABASE_ANON_KEY",
    "SUPABASE_SERVICE_ROLE_KEY",
    "SESSION_SECRET",
    "DELIVERY_ENCRYPTION_KEY",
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
  if (!!env.PAYMENT_VERIFICATION_URL !== !!env.PAYMENT_VERIFICATION_API_KEY)
    errors.push(
      "Configure both payment adapter URL and API key, or neither for manual review",
    );
  if (env.EPIC_PROVIDER === "mock" || env.FORTNITE_PROVIDER === "mock")
    errors.push("Mock providers are for private tests only");
  return errors;
}
