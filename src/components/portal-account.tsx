"use client";
import { useEffect, useState } from "react";
import Link from "next/link";
import { useRouter } from "next/navigation";
import { Button } from "./ui/button";
import type { CustomerProfile } from "@/lib/portal-types";
export class PortalError extends Error {
  readonly code?: string;
  constructor(message: string, code?: string) {
    super(message);
    this.code = code;
  }
}
export async function portalPost(url: string, body: unknown) {
  const response = await fetch(url, {
    method: "POST",
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify(body),
  });
  const data = await response.json();
  if (!response.ok)
    throw new PortalError(data.error || "Please try again", data.code);
  return data;
}
type AuthMode = "login" | "signup" | "recover" | "verify";
const RESEND_COOLDOWN_SECONDS = 60;
export function AccountAuth({
  next,
  google,
  emailRequired,
}: {
  next: string;
  google: boolean;
  emailRequired: boolean;
}) {
  const router = useRouter();
  const isOrderRedirect = next.includes("/orders/") || next.includes("/payment");
  const [mode, setMode] = useState<AuthMode>(
      isOrderRedirect ? "signup" : "login",
    ),
    [busy, setBusy] = useState(false),
    [error, setError] = useState(""),
    [message, setMessage] = useState(""),
    // Email or username awaiting verification; used by "Resend".
    [pending, setPending] = useState(""),
    [unverified, setUnverified] = useState(false),
    [cooldown, setCooldown] = useState(0);
  useEffect(() => {
    if (cooldown <= 0) return;
    const timer = setTimeout(() => setCooldown((c) => c - 1), 1000);
    return () => clearTimeout(timer);
  }, [cooldown]);
  function switchMode(value: AuthMode) {
    setMode(value);
    setError("");
    setMessage("");
    setUnverified(false);
  }
  async function resend() {
    if (!pending || cooldown > 0) return;
    setBusy(true);
    setError("");
    try {
      const result = await portalPost("/api/customer/auth", {
        action: "resend",
        identifier: pending,
      });
      setMessage(result.message);
      setCooldown(RESEND_COOLDOWN_SECONDS);
    } catch (e) {
      setError(e instanceof Error ? e.message : "Please try again");
    } finally {
      setBusy(false);
    }
  }
  async function submit(action: string, fields: Record<string, string> = {}) {
    setBusy(true);
    setError("");
    setMessage("");
    setUnverified(false);
    try {
      const result = await portalPost("/api/customer/auth", {
        action,
        next,
        ...fields,
      });
      if (result.url) window.location.assign(result.url);
      else if (result.needsConfirmation) {
        setPending(fields.email || fields.username || "");
        setMode("verify");
      } else if (result.message) setMessage(result.message);
      else {
        router.push(result.next);
        router.refresh();
      }
    } catch (e) {
      if (e instanceof PortalError && e.code === "email_not_verified") {
        setPending(fields.identifier || "");
        setUnverified(true);
      }
      setError(e instanceof Error ? e.message : "Sign-in failed");
    } finally {
      setBusy(false);
    }
  }
  const resendLabel =
    cooldown > 0 ? `Resend available in ${cooldown}s` : "Resend verification email";
  if (mode === "verify")
    return (
      <section className="portal-auth panel" aria-live="polite">
        <span className="eyebrow">VERIFY YOUR EMAIL</span>
        <h1>Check your inbox.</h1>
        <p>
          We sent a verification link to <strong>{pending}</strong>. Please
          verify your email to activate your account.
        </p>
        {isOrderRedirect && (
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
          loading={busy} disabled={busy || cooldown > 0}
          onClick={() => void resend()}
        >
          {busy ? "Sending…" : resendLabel}
        </Button>
        {error && (
          <p role="alert" className="error-notice">
            {error}
          </p>
        )}
        {message && (
          <p role="status" className="notice">
            {message}
          </p>
        )}
        <div className="portal-actions">
          <button type="button" onClick={() => switchMode("login")}>
            Already verified? Sign in
          </button>
        </div>
      </section>
    );
  const googleButton = google && mode !== "recover" && (
    <>
      <div className="portal-auth-divider" aria-hidden="true">
        <span>or</span>
      </div>
      <Button
        type="button"
        variant="outline"
        className="portal-google"
        loading={busy} disabled={busy}
        onClick={() => void submit("google")}
      >
        Continue with Google
      </Button>
    </>
  );
  return (
    <section className="portal-auth panel">
      {isOrderRedirect && (
        <div
          className="notice"
          style={{
            borderColor: "rgba(34, 197, 94, 0.4)",
            background: "rgba(34, 197, 94, 0.08)",
            marginBottom: "1.25rem",
            display: "flex",
            flexDirection: "column",
            gap: "4px",
          }}
        >
          <strong style={{ color: "#4ade80" }}>Your order is reserved!</strong>
          <span style={{ color: "#cbd5e1", fontSize: "0.88rem" }}>
            Create a quick store account (or sign in below) to view payment
            instructions and open your live order chat.
          </span>
        </div>
      )}
      <span className="eyebrow">YOUR YENELOOT ACCOUNT</span>
      <h1>
        {isOrderRedirect
          ? mode === "signup"
            ? "Complete your order access"
            : "Sign in to access your order"
          : mode === "signup"
            ? "Keep every order in one place."
            : mode === "recover"
              ? "Recover your account"
              : "Welcome back."}
      </h1>
      <p>
        Track payments, talk to our team, and find your deliveries whenever you
        need them.
      </p>
      <form
        key={mode}
        className="form-stack"
        onSubmit={(e) => {
          e.preventDefault();
          void submit(
            mode,
            Object.fromEntries(new FormData(e.currentTarget)) as Record<
              string,
              string
            >,
          );
        }}
      >
        {mode === "signup" ? (
          <>
            <label>
              Username
              <input
                name="username"
                autoComplete="username"
                required
                minLength={3}
                maxLength={24}
                pattern="[a-zA-Z][a-zA-Z0-9_]{2,23}"
                title="3–24 letters, numbers or underscores, starting with a letter"
              />
            </label>
            <small>
              Your store login, separate from your Epic or PlayStation username.
            </small>
            <label>
              {emailRequired ? "Email" : "Email (recommended)"}
              <input
                name="email"
                type="email"
                autoComplete="email"
                maxLength={254}
                required={emailRequired}
              />
            </label>
            <small>
              We&apos;ll send a link to verify it. A verified email lets you
              sign in with it and recover your account.
            </small>
          </>
        ) : (
          <label>
            Username or Email
            <input
              name="identifier"
              autoComplete="username"
              autoCapitalize="none"
              spellCheck={false}
              required
              maxLength={254}
            />
          </label>
        )}
        {mode !== "recover" && (
          <label>
            Password
            <input
              name="password"
              type="password"
              autoComplete={
                mode === "signup" ? "new-password" : "current-password"
              }
              minLength={mode === "signup" ? 12 : 1}
              maxLength={128}
              required
            />
          </label>
        )}
        {mode === "signup" && <small>Use at least 12 characters.</small>}
        <Button type="submit" loading={busy} disabled={busy}>
          {busy
            ? "Please wait…"
            : mode === "signup"
              ? isOrderRedirect
                ? "Create account & proceed to payment"
                : "Create account & continue"
              : mode === "recover"
                ? "Send recovery link"
                : isOrderRedirect
                  ? "Sign in & proceed to payment"
                  : "Sign in & continue"}
        </Button>
      </form>
      {googleButton}
      {error && (
        <div role="alert" className="error-notice">
          <p>{error}</p>
          {unverified && pending && (
            <Button
              type="button"
              variant="outline"
              loading={busy} disabled={busy || cooldown > 0}
              onClick={() => void resend()}
            >
              {resendLabel}
            </Button>
          )}
        </div>
      )}
      {message && (
        <p role="status" className="notice">
          {message}
        </p>
      )}
      <div className="portal-actions">
        <button
          type="button"
          onClick={() => switchMode(mode === "signup" ? "login" : "signup")}
        >
          {mode === "signup"
            ? "Already have an account? Sign in"
            : isOrderRedirect
              ? "New customer? Create account"
              : "Create an account"}
        </button>
        <button
          type="button"
          onClick={() => switchMode(mode === "recover" ? "login" : "recover")}
        >
          {mode === "recover" ? "Back to sign in" : "Forgot password?"}
        </button>
      </div>
    </section>
  );
}
export function CustomerLogout() {
  const router = useRouter();
  const [busy, setBusy] = useState(false);
  return (
    <Button
      variant="outline"
      loading={busy} disabled={busy}
      onClick={async () => {
        setBusy(true);
        try {
          await portalPost("/api/customer/auth", { action: "logout" });
          router.push("/");
          router.refresh();
        } finally {
          setBusy(false);
        }
      }}
    >
      Sign out
    </Button>
  );
}
export function ProfileForm({
  profile,
  platforms,
  next,
}: {
  profile: Pick<
    CustomerProfile,
    "username" | "displayName" | "phone" | "telegramUsername" | "gamingAccounts"
  >;
  platforms: { id: string; name: string }[];
  next?: string;
}) {
  const [busy, setBusy] = useState(false),
    [message, setMessage] = useState("");
  const router = useRouter();
  return (
    <form
      className="panel form-stack"
      onSubmit={async (e) => {
        e.preventDefault();
        setBusy(true);
        setMessage("");
        const f = new FormData(e.currentTarget);
        try {
          await portalPost("/api/customer/profile", {
            username: f.get("username"),
            displayName: f.get("displayName"),
            phone: f.get("phone"),
            telegramUsername: f.get("telegramUsername"),
            gamingAccounts: platforms
              .map((p) => ({
                platformId: p.id,
                username: String(f.get(`gaming-${p.id}`) || "").trim(),
              }))
              .filter((a) => a.username),
          });
          setMessage(
            "Profile saved. Existing orders keep the account details you confirmed at checkout.",
          );
          if (next) router.push(next);
          router.refresh();
        } catch (e) {
          setMessage(e instanceof Error ? e.message : "Could not save");
        } finally {
          setBusy(false);
        }
      }}
    >
      <h2>Your profile</h2>
      <label>
        YeneLoot username
        <input
          name="username"
          defaultValue={profile.username}
          required
          minLength={3}
          maxLength={24}
        />
      </label>
      <label>
        Display name
        <input
          name="displayName"
          defaultValue={profile.displayName}
          maxLength={80}
        />
      </label>
      <label>
        Phone (optional)
        <input
          name="phone"
          type="tel"
          defaultValue={profile.phone}
          maxLength={30}
        />
      </label>
      <label>
        Telegram (optional support contact)
        <input
          name="telegramUsername"
          defaultValue={profile.telegramUsername}
          maxLength={33}
        />
      </label>
      <h3>Saved gaming accounts</h3>
      <p>
        Use your public gaming names. Never enter gaming passwords or
        authentication codes.
      </p>
      {platforms.map((p) => (
        <label key={p.id}>
          {p.name}
          <input
            name={`gaming-${p.id}`}
            defaultValue={
              profile.gamingAccounts.find((a) => a.platformId === p.id)
                ?.username || ""
            }
            maxLength={64}
          />
        </label>
      ))}
      <Button type="submit" loading={busy} disabled={busy}>
        {busy ? "Saving…" : "Save profile"}
      </Button>
      {message && <p role="status">{message}</p>}
    </form>
  );
}
export function SecurityForm() {
  const [busy, setBusy] = useState(false),
    [message, setMessage] = useState("");
  return (
    <form
      className="panel form-stack"
      onSubmit={async (e) => {
        e.preventDefault();
        const form = e.currentTarget,
          f = new FormData(form);
        setBusy(true);
        try {
          await portalPost("/api/customer/auth", {
            action: "password",
            currentPassword: f.get("currentPassword"),
            password: f.get("password"),
          });
          form.reset();
          setMessage("Password updated. Other sessions have been signed out.");
        } catch (e) {
          setMessage(e instanceof Error ? e.message : "Could not update");
        } finally {
          setBusy(false);
        }
      }}
    >
      <h2>Change password</h2>
      <label>
        Current password
        <input
          name="currentPassword"
          type="password"
          autoComplete="current-password"
        />
      </label>
      <small>
        After using an email recovery link, you can leave the current password
        blank.
      </small>
      <label>
        New password
        <input
          name="password"
          type="password"
          minLength={12}
          maxLength={128}
          autoComplete="new-password"
          required
        />
      </label>
      <Button type="submit" loading={busy} disabled={busy}>
        Update password
      </Button>
      {message && <p role="status">{message}</p>}
    </form>
  );
}
export function SupportForm() {
  const router = useRouter();
  const [busy, setBusy] = useState(false),
    [error, setError] = useState(""),
    [key] = useState(() => crypto.randomUUID());
  return (
    <form
      className="panel form-stack"
      onSubmit={async (e) => {
        e.preventDefault();
        const f = new FormData(e.currentTarget);
        setBusy(true);
        try {
          const data = await portalPost("/api/customer/support", {
            topic: f.get("topic"),
            body: f.get("body"),
            clientMessageId: key,
          });
          router.push(`/account/chats/${data.id}`);
        } catch (e) {
          setError(e instanceof Error ? e.message : "Could not send");
        } finally {
          setBusy(false);
        }
      }}
    >
      <h2>How can we help?</h2>
      <p>
        Support is available before payment. For an existing paid order, use its
        order chat so the team has all the details.
      </p>
      <label>
        Topic
        <select name="topic">
          {["Order Help", "Payment", "Account", "Technical Issue", "Other"].map(
            (t) => (
              <option key={t}>{t}</option>
            ),
          )}
        </select>
      </label>
      <label>
        Your message
        <textarea
          name="body"
          maxLength={4000}
          required
          rows={5}
          placeholder="Include your order number if you have one."
        />
      </label>
      <Button type="submit" loading={busy} disabled={busy}>
        {busy ? "Opening conversation…" : "Start support conversation"}
      </Button>
      {error && <p role="alert">{error}</p>}
      <Link prefetch={false} href="/account/chats">View existing conversations</Link>
    </form>
  );
}
