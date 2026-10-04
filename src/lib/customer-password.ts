// Customer password rule (owner decision: 6 to 128 characters, no common
// passwords). Staff and admin passwords follow their own, stricter rules.
export const MIN_PASSWORD_LENGTH = 6;
export const MAX_PASSWORD_LENGTH = 128;
export const PASSWORD_RULE_TEXT = `Use at least ${MIN_PASSWORD_LENGTH} characters.`;
export const PASSWORD_TOO_SHORT = `Use at least ${MIN_PASSWORD_LENGTH} characters for your password`;
export const PASSWORD_TOO_COMMON = "Choose a less common password";

export const COMMON_PASSWORDS: ReadonlySet<string> = new Set([
  "123456",
  "1234567",
  "12345678",
  "123456789",
  "1234567890",
  "654321",
  "666666",
  "111111",
  "222222",
  "121212",
  "112233",
  "123123",
  "000000",
  "0000000",
  "00000000",
  "abc123",
  "abcdef",
  "abcd1234",
  "qwerty",
  "qwerty1",
  "qwerty12",
  "qwerty123",
  "qwertyuiop",
  "asdfgh",
  "asdfghjkl",
  "zxcvbn",
  "zxcvbnm",
  "password",
  "password1",
  "password12",
  "password123",
  "passw0rd",
  "p@ssw0rd",
  "iloveyou",
  "letmein",
  "welcome",
  "admin123",
  "monkey",
  "dragon",
  "football",
  "fortnite",
  "playstation",
  "epicgames",
  "yeneloot",
  "yeneloot1",
  "yeneloot12",
  "yeneloot123",
  "ethiopia",
  "ethiopia1",
  "ethiopia123",
]);

function isRun(value: string) {
  if (value.length < 4) return false;
  let up = true,
    down = true;
  for (let i = 1; i < value.length; i++) {
    const step = value.charCodeAt(i) - value.charCodeAt(i - 1);
    if (step !== 1) up = false;
    if (step !== -1) down = false;
  }
  return up || down;
}

/**
 * Why a password is not acceptable, or null when it is fine. `context`
 * carries the account's own username/email so the password cannot simply be
 * the login name.
 */
export function passwordProblem(
  password: string,
  context: { username?: string | null; email?: string | null } = {},
): string | null {
  if (password.length < MIN_PASSWORD_LENGTH) return PASSWORD_TOO_SHORT;
  if (password.length > MAX_PASSWORD_LENGTH)
    return `Use at most ${MAX_PASSWORD_LENGTH} characters for your password`;
  const value = password.toLowerCase();
  if (COMMON_PASSWORDS.has(value)) return PASSWORD_TOO_COMMON;
  if (/^(.)\1+$/.test(value) || isRun(value)) return PASSWORD_TOO_COMMON;
  const email = (context.email ?? "").trim().toLowerCase();
  const own = [
    context.username?.trim().toLowerCase(),
    email,
    email.split("@")[0],
  ].filter((v): v is string => !!v);
  if (own.includes(value)) return PASSWORD_TOO_COMMON;
  return null;
}
