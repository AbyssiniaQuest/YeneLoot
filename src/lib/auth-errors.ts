// Turns Supabase Auth failures into customer-safe wording. Pure, so it can be
// tested without a Supabase project.
export const ACCOUNT_UNAVAILABLE =
  "Account could not be created. Try signing in or recovering your account.";
export const EMAIL_UNAVAILABLE_NOW =
  "We can't send email right now, try again in a few minutes.";
export const GENERIC_ACCOUNT_FAILURE =
  "We could not complete that right now. Please try again in a few minutes.";
export const NEUTRAL_EMAIL_SENT =
  "If an account matches, an email is on its way. If nothing arrives in 5 minutes (check spam), try again.";

export type AuthFailure = {
  code?: string;
  message?: string;
  status?: number;
} | null;

export type AuthFailureKind =
  | "email-rate-limit"
  | "request-rate-limit"
  | "invalid-email"
  | "weak-password"
  | "exists"
  | "signups-disabled"
  | "unavailable"
  | "other";

export function classifyAuthFailure(error: AuthFailure): AuthFailureKind {
  if (!error) return "other";
  const code = (error.code ?? "").toLowerCase(),
    message = error.message ?? "";
  if (code === "over_email_send_rate_limit" || /email rate limit/i.test(message))
    return "email-rate-limit";
  if (code === "over_request_rate_limit" || error.status === 429)
    return "request-rate-limit";
  if (
    code === "email_address_invalid" ||
    code === "email_address_not_authorized" ||
    /email address .* is invalid/i.test(message)
  )
    return "invalid-email";
  if (code === "weak_password" || /password (is )?(too )?(weak|short)/i.test(message))
    return "weak-password";
  if (
    code === "user_already_exists" ||
    code === "email_exists" ||
    /already (been )?registered/i.test(message)
  )
    return "exists";
  if (code === "signup_disabled" || code === "email_provider_disabled")
    return "signups-disabled";
  if (
    (error.status ?? 0) >= 500 ||
    code === "unexpected_failure" ||
    /fetch failed|network|timeout|timed out/i.test(message)
  )
    return "unavailable";
  return "other";
}

/** The message for a failed sign-up or email-sending call. */
export function signUpFailureMessage(error: AuthFailure): string {
  switch (classifyAuthFailure(error)) {
    case "email-rate-limit":
    case "request-rate-limit":
      return EMAIL_UNAVAILABLE_NOW;
    case "invalid-email":
      return "Enter a valid email address that can receive mail.";
    case "weak-password":
      return /length|short/i.test(error?.message ?? "")
        ? "That password is shorter than our sign-in service allows. Try a longer one."
        : "Choose a less common password";
    case "exists":
      return ACCOUNT_UNAVAILABLE;
    case "signups-disabled":
      return "New accounts are temporarily unavailable. Please try again later.";
    case "unavailable":
      return GENERIC_ACCOUNT_FAILURE;
    default:
      return GENERIC_ACCOUNT_FAILURE;
  }
}

/** Field the failure belongs to, when there is one. */
export function signUpFailureField(error: AuthFailure): string | undefined {
  switch (classifyAuthFailure(error)) {
    case "invalid-email":
      return "email";
    case "weak-password":
      return "password";
    default:
      return undefined;
  }
}

/** Whether a failed email send is worth reporting as "can't send right now". */
export function isEmailSendFailure(error: AuthFailure) {
  const kind = classifyAuthFailure(error);
  return kind === "email-rate-limit" || kind === "request-rate-limit";
}
