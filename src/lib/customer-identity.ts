// Pure helpers that turn a Google/Supabase identity into a readable YeneLoot
// username and display name. Kept free of server-only imports so it is
// unit-testable; the username rules mirror `customerUsername`.
const USERNAME = /^[a-z][a-z0-9_]{2,23}$/;
const MAX_LENGTH = 24;

/** Lowercase letters, digits and single underscores, starting with a letter. */
export function sanitizeUsernameBase(raw: string | null | undefined) {
  const cleaned = (raw ?? "")
    .normalize("NFKD")
    .replace(/[̀-ͯ]/g, "")
    .toLowerCase()
    .replace(/[^a-z0-9]+/g, "_")
    .replace(/_+/g, "_")
    .replace(/^[^a-z]+/, "")
    .replace(/_+$/, "")
    .slice(0, MAX_LENGTH)
    .replace(/_+$/, "");
  return USERNAME.test(cleaned) ? cleaned : "";
}

/** The part of an email before the "@", without any "+tag". */
export function emailPrefix(email: string | null | undefined) {
  return (email ?? "").split("@")[0].split("+")[0];
}

/** First usable base: email prefix, then full name, then a neutral default. */
export function usernameBase(
  email: string | null | undefined,
  fullName: string | null | undefined,
) {
  return (
    sanitizeUsernameBase(emailPrefix(email)) ||
    sanitizeUsernameBase(fullName) ||
    "player"
  );
}

/**
 * Picks an unused username: the base itself, then base + "_NN" (two random
 * digits), widening to more digits only if every two-digit suffix is taken.
 * Never produces random hex strings.
 */
export function pickUsername(
  base: string,
  isTaken: (username: string) => boolean,
  random: (min: number, max: number) => number,
) {
  if (!isTaken(base)) return base;
  for (const digits of [2, 3, 4, 6]) {
    const room = MAX_LENGTH - digits - 1;
    const stem = base.slice(0, room).replace(/_+$/, "");
    const low = 10 ** (digits - 1),
      high = 10 ** digits;
    const attempts = digits === 2 ? 30 : 20;
    for (let i = 0; i < attempts; i++) {
      const candidate = `${stem}_${random(low, high)}`;
      if (USERNAME.test(candidate) && !isTaken(candidate)) return candidate;
    }
  }
  // Exhaustive fallback keeps the result deterministic and still readable.
  for (let n = 1; n < 1_000_000; n++) {
    const suffix = `_${n}`;
    const candidate = `${base.slice(0, MAX_LENGTH - suffix.length)}${suffix}`;
    if (USERNAME.test(candidate) && !isTaken(candidate)) return candidate;
  }
  throw new Error("No username is available");
}

/**
 * A readable username for a new email account: the email prefix, made unique
 * with a numeric suffix when taken (never a random string).
 */
export function generateUsernameForEmail(
  email: string | null | undefined,
  isTaken: (username: string) => boolean,
  random: (min: number, max: number) => number,
  fullName?: string | null,
) {
  return pickUsername(usernameBase(email, fullName), isTaken, random);
}

/**
 * Only in-app destinations may follow a sign-in round trip. Anything else
 * falls back to the account overview.
 */
export function safeNext(value: string | null | undefined) {
  return value &&
    (/^\/(account|order|request)(\/|\?|$)/.test(value) ||
      /^\/fortnite\/vbucks(?:\/[^/?#]+)?(?:\?.*)?$/.test(value)) &&
    !/[\\\r\n]/.test(value)
    ? value
    : "/account";
}

const GENERATED_LOGIN_SUFFIX = "@accounts.yeneloot.invalid";
/** True for the placeholder login address given to username-only accounts. */
export function isGeneratedLoginEmail(email: string | null | undefined) {
  return (email ?? "").toLowerCase().endsWith(GENERATED_LOGIN_SUFFIX);
}

/** Google's full name when present, otherwise the cleaned email prefix. */
export function displayNameFor(
  fullName: string | null | undefined,
  email: string | null | undefined,
) {
  const name = (fullName ?? "")
    // eslint-disable-next-line no-control-regex
    .replace(/[\u0000-\u001f\u007f]/g, " ")
    .replace(/\s+/g, " ")
    .trim()
    .slice(0, 80)
    .trim();
  if (name) return name;
  return emailPrefix(email)
    .replace(/[^\p{L}\p{N}._-]+/gu, "")
    .slice(0, 80);
}
