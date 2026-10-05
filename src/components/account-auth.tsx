"use client";
import { useEffect, useRef, useState, type FormEvent } from "react";
import { useRouter } from "next/navigation";
import { Button } from "./ui/button";
import { PasswordField, TextField } from "./password-field";
import { PortalError, portalPost } from "@/lib/client-fetch";
import {
  MIN_PASSWORD_LENGTH,
  PASSWORD_RULE_TEXT,
} from "@/lib/customer-password";
import "./auth-ui.css";

type View = "login" | "signup" | "recover" | "verify";
type Values = {
  email: string;
  username: string;
  identifier: string;
  password: string;
};
const RESEND_COOLDOWN_SECONDS = 60;
// Server field names that have an input on screen, and that input's id.
const FIELD_IDS: Record<string, string> = {
  email: "auth-email",
  username: "auth-username",
  password: "auth-password",
  identifier: "auth-identifier",
  noEmail: "auth-no-email",
};

export function AccountAuth({
  next,
  google,
  emailRequired,
  defaultMode = "login",
  orderReserved = false,
}: {
  next: string;
  google: boolean;
  emailRequired: boolean;
  /** "signup" only on the first-purchase redirect from checkout. */
  defaultMode?: "login" | "signup";
  /** A guest order created on this browser is waiting to be saved. */
  orderReserved?: boolean;
}) {
  const router = useRouter();
  const [view, setView] = useState<View>(defaultMode),
    [busy, setBusy] = useState(false),
    [googleBusy, setGoogleBusy] = useState(false),
    [error, setError] = useState(""),
    [message, setMessage] = useState(""),
    [fieldErrors, setFieldErrors] = useState<Record<string, string>>({}),
    // Typed values live here, not in the inputs, so switching tabs keeps them.
    [values, setValues] = useState<Values>({
      email: "",
      username: "",
      identifier: "",
      password: "",
    }),
    [usernameMode, setUsernameMode] = useState(false),
    [noEmailAck, setNoEmailAck] = useState(false),
    // Email or username awaiting verification; used by "Resend".
    [pending, setPending] = useState(""),
    [unverified, setUnverified] = useState(false),
    [cooldown, setCooldown] = useState(0),
    [changingEmail, setChangingEmail] = useState(false),
    [newEmail, setNewEmail] = useState(""),
    [confirmPassword, setConfirmPassword] = useState("");
  const headingRef = useRef<HTMLHeadingElement>(null),
    errorRef = useRef<HTMLDivElement>(null),
    messageRef = useRef<HTMLParagraphElement>(null);
  const locked = busy || googleBusy;
  const tabbed = view === "login" || view === "signup";

  useEffect(() => {
    if (cooldown <= 0) return;
    const timer = setTimeout(() => setCooldown((c) => c - 1), 1000);
    return () => clearTimeout(timer);
  }, [cooldown]);
  // Moving to the verify or recovery screen: put focus on its heading.
  useEffect(() => {
    if (view === "verify" || view === "recover") headingRef.current?.focus();
  }, [view]);
  // Waiting for the email link: when it is opened in this browser the customer
  // is signed in, so carry on to where they were without another tap.
  const waitingForEmail = view === "verify" || (unverified && !!pending);
  useEffect(() => {
    if (!waitingForEmail) return;
    let stopped = false,
      inFlight = false;
    const started = Date.now();
    const check = async () => {
      if (
        stopped ||
        inFlight ||
        document.visibilityState !== "visible" ||
        Date.now() - started > 20 * 60_000
      )
        return;
      inFlight = true;
      try {
        const result = await portalPost("/api/customer/auth", {
          action: "status",
          next,
        });
        if (!stopped && typeof result.next === "string") {
          stopped = true;
          router.push(result.next);
          router.refresh();
        }
      } catch {
        // Quietly try again on the next tick.
      } finally {
        inFlight = false;
      }
    };
    const timer = setInterval(() => void check(), 5000);
    document.addEventListener("visibilitychange", check);
    return () => {
      stopped = true;
      clearInterval(timer);
      document.removeEventListener("visibilitychange", check);
    };
  }, [waitingForEmail, next, router]);
  // Bring a new error or confirmation into view and move focus to it.
  useEffect(() => {
    const el = error ? errorRef.current : message ? messageRef.current : null;
    if (!el) return;
    el.scrollIntoView({ block: "nearest" });
    el.focus({ preventScroll: true });
  }, [error, message]);
  // Coming back with the browser's back button must not leave buttons busy.
  useEffect(() => {
    const reset = (event: PageTransitionEvent) => {
      if (!event.persisted) return;
      setBusy(false);
      setGoogleBusy(false);
    };
    window.addEventListener("pageshow", reset);
    return () => window.removeEventListener("pageshow", reset);
  }, []);

  function setValue(name: keyof Values, value: string) {
    setValues((current) => ({ ...current, [name]: value }));
    setFieldErrors((current) => {
      if (!current[name]) return current;
      const rest = { ...current };
      delete rest[name];
      return rest;
    });
  }
  function clearFeedback() {
    setError("");
    setMessage("");
    setFieldErrors({});
    setUnverified(false);
  }
  function selectView(value: View) {
    // Carry what was typed across: an email typed while signing up is the
    // sign-in identifier, and the other way round.
    if (value === "login" && !values.identifier)
      setValues((v) => ({ ...v, identifier: v.email || v.username }));
    if (value === "signup" && !values.email && values.identifier.includes("@"))
      setValues((v) => ({ ...v, email: v.identifier }));
    setView(value);
    clearFeedback();
  }
  function fail(e: unknown, fallback: string) {
    const failure = e instanceof PortalError ? e : null;
    const id = failure?.field ? FIELD_IDS[failure.field] : undefined;
    if (failure?.field && id && document.getElementById(id)) {
      setError("");
      setFieldErrors({ [failure.field]: failure.message });
      document.getElementById(id)?.focus();
      return;
    }
    setError(e instanceof Error ? e.message : fallback);
  }

  async function resend() {
    if (!pending || cooldown > 0) return;
    setBusy(true);
    setError("");
    try {
      const result = await portalPost("/api/customer/auth", {
        action: "resend",
        identifier: pending,
        next,
      });
      setMessage(result.message);
      setCooldown(RESEND_COOLDOWN_SECONDS);
    } catch (e) {
      setError(e instanceof Error ? e.message : "Please try again");
    } finally {
      setBusy(false);
    }
  }
  async function submit(action: string, fields: Record<string, unknown>) {
    setBusy(true);
    clearFeedback();
    try {
      const result = await portalPost("/api/customer/auth", {
        action,
        next,
        ...fields,
      });
      if (result.url) {
        // Stay busy: the page is navigating to Google and must not be tapped again.
        setGoogleBusy(true);
        window.location.assign(result.url);
        return;
      }
      if (result.needsConfirmation) {
        setPending(String(fields.email || ""));
        setView("verify");
      } else if (result.message) setMessage(result.message);
      else {
        router.push(result.next);
        router.refresh();
        return; // leave the form locked until the next page is shown
      }
    } catch (e) {
      if (e instanceof PortalError && e.code === "email_not_verified") {
        setPending(String(fields.identifier || ""));
        setUnverified(true);
      }
      setGoogleBusy(false);
      fail(e, "Sign-in failed");
    }
    setBusy(false);
  }
  async function continueWithGoogle() {
    setGoogleBusy(true);
    clearFeedback();
    try {
      const result = await portalPost("/api/customer/auth", {
        action: "google",
        next,
      });
      window.location.assign(result.url);
      // Not reset: the button stays busy until the browser actually leaves.
    } catch (e) {
      setGoogleBusy(false);
      fail(e, "Google sign-in failed");
    }
  }
  async function changeEmail(event: FormEvent) {
    event.preventDefault();
    setBusy(true);
    setError("");
    setMessage("");
    try {
      const result = await portalPost("/api/customer/auth", {
        action: "change-signup-email",
        email: pending,
        newEmail,
        password: values.password || confirmPassword,
        next,
      });
      if (result.needsConfirmation) {
        const address = newEmail.trim().toLowerCase();
        setPending(address);
        setValue("email", address);
        setChangingEmail(false);
        setConfirmPassword("");
        setCooldown(RESEND_COOLDOWN_SECONDS);
        setMessage(`We sent a new verification link to ${address}.`);
      }
    } catch (e) {
      setError(e instanceof Error ? e.message : "Please try again");
    } finally {
      setBusy(false);
    }
  }
  function onSubmit(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    if (view === "signup")
      void submit(
        "signup",
        usernameMode
          ? {
              username: values.username,
              password: values.password,
              noEmail: noEmailAck,
            }
          : { email: values.email, password: values.password },
      );
    else if (view === "recover")
      void submit("recover", { identifier: values.identifier });
    else
      void submit("login", {
        identifier: values.identifier,
        password: values.password,
      });
  }
  function onTabKey(event: React.KeyboardEvent<HTMLButtonElement>) {
    if (event.key !== "ArrowLeft" && event.key !== "ArrowRight") return;
    event.preventDefault();
    const target = view === "login" ? "signup" : "login";
    selectView(target);
    requestAnimationFrame(() =>
      document.getElementById(`auth-tab-${target}`)?.focus(),
    );
  }

  const resendLabel =
    cooldown > 0
      ? `Resend available in ${cooldown}s`
      : "Resend verification email";

  if (view === "verify")
    return (
      <section className="portal-auth panel" aria-live="polite">
        <span className="eyebrow">VERIFY YOUR EMAIL</span>
        <h1 ref={headingRef} tabIndex={-1}>
          Check your inbox.
        </h1>
        <p>
          We sent a verification link to <strong>{pending}</strong>. Please
          verify your email to activate your account.
        </p>
        {orderReserved && (
          <p className="notice">
            Your order is saved on this browser. Open the link here to continue
            straight to payment.
          </p>
        )}
        <small>
          The link expires after a while. Can&apos;t find it? Check your spam
          or promotions folder.
        </small>
        <Button
          variant="outline"
          loading={busy}
          disabled={busy || cooldown > 0}
          onClick={() => void resend()}
        >
          {busy ? "Sending…" : resendLabel}
        </Button>
        {changingEmail ? (
          <form className="form-stack" onSubmit={changeEmail} method="post">
            <TextField
              id="auth-new-email"
              label="Correct email address"
              type="email"
              inputMode="email"
              autoComplete="email"
              autoCapitalize="none"
              autoCorrect="off"
              spellCheck={false}
              enterKeyHint={values.password ? "go" : "next"}
              maxLength={254}
              required
              value={newEmail}
              onChange={(e) => setNewEmail(e.target.value)}
            />
            {!values.password && (
              <PasswordField
                id="auth-confirm-password"
                label="Your password"
                hint="Enter the password you chose, to confirm it is you."
                autoComplete="current-password"
                enterKeyHint="go"
                required
                value={confirmPassword}
                onChange={(e) => setConfirmPassword(e.target.value)}
              />
            )}
            <div className="auth-form-actions">
              <Button type="submit" loading={busy} disabled={busy}>
                {busy ? "Sending…" : "Send link to this email"}
              </Button>
              <button
                type="button"
                className="auth-link"
                onClick={() => setChangingEmail(false)}
              >
                Cancel
              </button>
            </div>
          </form>
        ) : (
          <div className="portal-actions">
            <button
              type="button"
              className="auth-link"
              onClick={() => {
                setChangingEmail(true);
                setNewEmail("");
                setError("");
                setMessage("");
              }}
            >
              Wrong email? Change it
            </button>
            <button
              type="button"
              className="auth-link"
              onClick={() => {
                setChangingEmail(false);
                selectView("signup");
              }}
            >
              Start over
            </button>
          </div>
        )}
        {error && (
          <p
            ref={errorRef}
            tabIndex={-1}
            role="alert"
            className="error-notice auth-message"
          >
            {error}
          </p>
        )}
        {message && (
          <p
            ref={messageRef}
            tabIndex={-1}
            role="status"
            className="notice auth-message"
          >
            {message}
          </p>
        )}
        <div className="portal-actions">
          <button
            type="button"
            className="auth-link"
            onClick={() => selectView("login")}
          >
            Already verified? Sign in
          </button>
        </div>
      </section>
    );

  const googleBlock = google && tabbed && (
    <>
      <Button
        type="button"
        variant="outline"
        className="portal-google"
        loading={googleBusy}
        disabled={locked}
        onClick={() => void continueWithGoogle()}
      >
        Continue with Google
      </Button>
      <div className="portal-auth-divider" aria-hidden="true">
        <span>or</span>
      </div>
    </>
  );
  const heading =
    view === "recover"
      ? "Recover your account"
      : view === "signup"
        ? orderReserved
          ? "Complete your order access"
          : "Create your YeneLoot account"
        : orderReserved
          ? "Sign in to access your order"
          : "Welcome back.";
  const submitLabel = busy
    ? "Please wait…"
    : view === "signup"
      ? orderReserved
        ? "Create account & proceed to payment"
        : "Create account & continue"
      : view === "recover"
        ? "Send recovery link"
        : orderReserved
          ? "Sign in & proceed to payment"
          : "Sign in & continue";

  return (
    <section className="portal-auth panel">
      {orderReserved && (
        <div className="auth-banner">
          <strong>Your order is reserved!</strong>
          <span>
            Create a quick store account (or sign in) to view payment
            instructions and open your live order chat.
          </span>
        </div>
      )}
      <span className="eyebrow">YOUR YENELOOT ACCOUNT</span>
      <h1 ref={headingRef} tabIndex={-1}>
        {heading}
      </h1>
      <p>
        {view === "recover"
          ? "We'll email a link to choose a new password if your account has an email address."
          : "Track payments, talk to our team, and find your deliveries whenever you need them."}
      </p>
      {tabbed && (
        <div className="auth-tabs" role="tablist" aria-label="Account access">
          {(
            [
              ["login", "Sign in"],
              ["signup", "Create account"],
            ] as const
          ).map(([id, label]) => (
            <button
              key={id}
              type="button"
              role="tab"
              id={`auth-tab-${id}`}
              aria-selected={view === id}
              aria-controls="auth-panel"
              tabIndex={view === id ? 0 : -1}
              onClick={() => selectView(id)}
              onKeyDown={onTabKey}
            >
              {label}
            </button>
          ))}
        </div>
      )}
      <div
        id="auth-panel"
        className="form-stack"
        role={tabbed ? "tabpanel" : undefined}
        aria-labelledby={tabbed ? `auth-tab-${view}` : undefined}
      >
        {googleBlock}
        <form className="form-stack" method="post" onSubmit={onSubmit}>
          {view === "signup" && !usernameMode && (
            <>
              <TextField
                id="auth-email"
                name="email"
                label="Email"
                type="email"
                inputMode="email"
                autoComplete="email"
                autoCapitalize="none"
                autoCorrect="off"
                spellCheck={false}
                enterKeyHint="next"
                maxLength={254}
                required
                value={values.email}
                onChange={(e) => setValue("email", e.target.value)}
                error={fieldErrors.email}
                hint="We'll send a link to verify it. It lets you reset your password and sign in with your email."
              />
              <PasswordField
                id="auth-password"
                name="password"
                label="Password"
                hint={PASSWORD_RULE_TEXT}
                autoComplete="current-password"
                enterKeyHint="go"
                minLength={MIN_PASSWORD_LENGTH}
                maxLength={128}
                required
                value={values.password}
                onChange={(e) => setValue("password", e.target.value)}
                error={fieldErrors.password}
              />
              {!emailRequired && (
                <button
                  type="button"
                  className="auth-link"
                  onClick={() => {
                    setUsernameMode(true);
                    clearFeedback();
                  }}
                >
                  No email? Use a username instead
                </button>
              )}
            </>
          )}
          {view === "signup" && usernameMode && (
            <>
              <TextField
                id="auth-username"
                name="username"
                label="Username"
                autoComplete="username"
                autoCapitalize="none"
                autoCorrect="off"
                spellCheck={false}
                enterKeyHint="next"
                required
                minLength={3}
                maxLength={24}
                pattern="[a-zA-Z][a-zA-Z0-9_]{2,23}"
                title="3–24 letters, numbers or underscores, starting with a letter"
                value={values.username}
                onChange={(e) => setValue("username", e.target.value)}
                error={fieldErrors.username}
                hint="Your store login, separate from your Epic or PlayStation username."
              />
              <PasswordField
                id="auth-password"
                name="password"
                label="Password"
                hint={PASSWORD_RULE_TEXT}
                autoComplete="current-password"
                enterKeyHint="go"
                minLength={MIN_PASSWORD_LENGTH}
                maxLength={128}
                required
                value={values.password}
                onChange={(e) => setValue("password", e.target.value)}
                error={fieldErrors.password}
              />
              <div className="auth-field">
                <label className="auth-checkbox" htmlFor="auth-no-email">
                  <input
                    id="auth-no-email"
                    name="noEmail"
                    type="checkbox"
                    required
                    checked={noEmailAck}
                    onChange={(e) => {
                      setNoEmailAck(e.target.checked);
                      setFieldErrors({});
                    }}
                    aria-invalid={fieldErrors.noEmail ? true : undefined}
                    aria-describedby={
                      fieldErrors.noEmail ? "auth-no-email-error" : undefined
                    }
                  />
                  <span>
                    I don&apos;t have an email (you won&apos;t be able to reset
                    your password)
                  </span>
                </label>
                {fieldErrors.noEmail && (
                  <small
                    id="auth-no-email-error"
                    className="auth-field-error"
                    role="alert"
                  >
                    {fieldErrors.noEmail}
                  </small>
                )}
              </div>
              <button
                type="button"
                className="auth-link"
                onClick={() => {
                  setUsernameMode(false);
                  clearFeedback();
                }}
              >
                Use an email instead
              </button>
            </>
          )}
          {view === "login" && (
            <>
              <TextField
                id="auth-identifier"
                name="identifier"
                label="Email or username"
                autoComplete="username"
                autoCapitalize="none"
                autoCorrect="off"
                spellCheck={false}
                enterKeyHint="next"
                required
                maxLength={254}
                value={values.identifier}
                onChange={(e) => setValue("identifier", e.target.value)}
                error={fieldErrors.identifier}
              />
              <PasswordField
                id="auth-password"
                name="password"
                label="Password"
                autoComplete="current-password"
                enterKeyHint="go"
                maxLength={128}
                required
                value={values.password}
                onChange={(e) => setValue("password", e.target.value)}
                error={fieldErrors.password}
              />
            </>
          )}
          {view === "recover" && (
            <TextField
              id="auth-identifier"
              name="identifier"
              label="Email or username"
              autoComplete="username"
              autoCapitalize="none"
              autoCorrect="off"
              spellCheck={false}
              enterKeyHint="go"
              required
              maxLength={254}
              value={values.identifier}
              onChange={(e) => setValue("identifier", e.target.value)}
              error={fieldErrors.identifier}
              hint="Reset links go to the email on the account. A username-only account has no email, so it can't be reset here. Contact support if that is yours."
            />
          )}
          <div className="auth-form-actions">
            <Button type="submit" loading={busy} disabled={locked}>
              {submitLabel}
            </Button>
            {view === "login" && (
              <button
                type="button"
                className="auth-link"
                onClick={() => selectView("recover")}
              >
                Forgot password?
              </button>
            )}
            {view === "recover" && (
              <button
                type="button"
                className="auth-link"
                onClick={() => selectView("login")}
              >
                Back to sign in
              </button>
            )}
          </div>
        </form>
      </div>
      {error && (
        <div
          ref={errorRef}
          tabIndex={-1}
          role="alert"
          className="error-notice auth-message"
        >
          <p>{error}</p>
          {unverified && pending && (
            <Button
              type="button"
              variant="outline"
              loading={busy}
              disabled={busy || cooldown > 0}
              onClick={() => void resend()}
            >
              {resendLabel}
            </Button>
          )}
        </div>
      )}
      {message && (
        <p
          ref={messageRef}
          tabIndex={-1}
          role="status"
          className="notice auth-message"
        >
          {message}
        </p>
      )}
    </section>
  );
}
