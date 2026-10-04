import { describe, expect, it } from "vitest";
import {
  ACCOUNT_UNAVAILABLE,
  EMAIL_UNAVAILABLE_NOW,
  GENERIC_ACCOUNT_FAILURE,
  NEUTRAL_EMAIL_SENT,
  classifyAuthFailure,
  isEmailSendFailure,
  signUpFailureField,
  signUpFailureMessage,
} from "@/lib/auth-errors";

describe("Supabase sign-up failures", () => {
  it("maps email sending limits to a truthful, retryable message", () => {
    for (const error of [
      { code: "over_email_send_rate_limit", status: 429, message: "email rate limit exceeded" },
      { code: "over_request_rate_limit", status: 429 },
      { status: 429, message: "Too many requests" },
    ]) {
      expect(signUpFailureMessage(error)).toBe(EMAIL_UNAVAILABLE_NOW);
      expect(isEmailSendFailure(error)).toBe(true);
    }
    expect(EMAIL_UNAVAILABLE_NOW).toBe(
      "We can't send email right now, try again in a few minutes.",
    );
  });
  it("keeps the neutral account message only for the account-exists case", () => {
    expect(signUpFailureMessage({ code: "user_already_exists" })).toBe(ACCOUNT_UNAVAILABLE);
    expect(signUpFailureMessage({ code: "email_exists" })).toBe(ACCOUNT_UNAVAILABLE);
    expect(signUpFailureMessage({ message: "User already registered" })).toBe(ACCOUNT_UNAVAILABLE);
    for (const error of [
      { code: "unexpected_failure", status: 500 },
      { status: 502, message: "bad gateway" },
      { message: "fetch failed" },
      { code: "something_new" },
      null,
    ])
      expect(signUpFailureMessage(error)).toBe(GENERIC_ACCOUNT_FAILURE);
    expect(GENERIC_ACCOUNT_FAILURE).not.toMatch(/recover|signing in/i);
  });
  it("points invalid email and weak password at their fields", () => {
    expect(classifyAuthFailure({ code: "email_address_invalid" })).toBe("invalid-email");
    expect(signUpFailureField({ code: "email_address_invalid" })).toBe("email");
    expect(signUpFailureField({ code: "weak_password", message: "Password should be at least 8 characters" })).toBe("password");
    expect(signUpFailureMessage({ code: "weak_password", message: "Password should be at least 8 characters (length)" })).toMatch(/shorter than/);
    expect(signUpFailureMessage({ code: "weak_password", message: "Password is known to be weak" })).toBe("Choose a less common password");
    expect(signUpFailureField({ code: "user_already_exists" })).toBeUndefined();
  });
  it("uses one non-enumerating wording for recover and resend", () => {
    expect(NEUTRAL_EMAIL_SENT).toMatch(/^If an account matches/);
    expect(NEUTRAL_EMAIL_SENT).toMatch(/5 minutes/);
    expect(NEUTRAL_EMAIL_SENT).not.toMatch(/verified recovery email/i);
  });
});
