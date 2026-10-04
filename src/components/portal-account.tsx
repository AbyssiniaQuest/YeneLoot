"use client";
import { useRef, useState, type FormEvent } from "react";
import Link from "next/link";
import { useRouter } from "next/navigation";
import { Button } from "./ui/button";
import { PasswordField, TextField } from "./password-field";
import { PortalError, portalPost } from "@/lib/client-fetch";
import {
  MIN_PASSWORD_LENGTH,
  PASSWORD_RULE_TEXT,
} from "@/lib/customer-password";
import type { CustomerProfile } from "@/lib/portal-types";
import "./auth-ui.css";

// Shared by chat, payment and admin components.
export { PortalError, portalPost };

/** Moves keyboard and screen-reader attention to a new message. */
function useAnnounce() {
  const ref = useRef<HTMLParagraphElement>(null);
  return {
    ref,
    announce() {
      requestAnimationFrame(() => {
        const el = ref.current;
        if (!el) return;
        el.scrollIntoView({ block: "nearest" });
        el.focus({ preventScroll: true });
      });
    },
  };
}

type Feedback = { kind: "error" | "success"; text: string } | null;

function FeedbackMessage({
  feedback,
  messageRef,
}: {
  feedback: Feedback;
  messageRef: React.RefObject<HTMLParagraphElement | null>;
}) {
  if (!feedback) return null;
  return feedback.kind === "error" ? (
    <p
      ref={messageRef}
      tabIndex={-1}
      role="alert"
      className="error-notice auth-message"
    >
      {feedback.text}
    </p>
  ) : (
    <p
      ref={messageRef}
      tabIndex={-1}
      role="status"
      className="notice auth-message"
    >
      {feedback.text}
    </p>
  );
}

export function CustomerLogout() {
  const router = useRouter();
  const [busy, setBusy] = useState(false),
    [error, setError] = useState("");
  return (
    <>
      <Button
        variant="outline"
        loading={busy}
        disabled={busy}
        onClick={async () => {
          setBusy(true);
          setError("");
          try {
            await portalPost("/api/customer/auth", { action: "logout" });
            router.push("/");
            router.refresh();
          } catch (e) {
            setError(
              e instanceof Error
                ? e.message
                : "Could not sign out. Please try again.",
            );
            setBusy(false);
          }
        }}
      >
        Sign out
      </Button>
      {error && (
        <span role="alert" className="field-error">
          {error}
        </span>
      )}
    </>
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
    [feedback, setFeedback] = useState<Feedback>(null),
    [usernameError, setUsernameError] = useState("");
  const { ref, announce } = useAnnounce();
  const router = useRouter();
  return (
    <form
      className="panel form-stack"
      method="post"
      onSubmit={async (e) => {
        e.preventDefault();
        setBusy(true);
        setFeedback(null);
        setUsernameError("");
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
          setFeedback({
            kind: "success",
            text: "Profile saved. Existing orders keep the account details you confirmed at checkout.",
          });
          announce();
          if (next) router.push(next);
          router.refresh();
        } catch (e) {
          const message = e instanceof Error ? e.message : "Could not save";
          if (e instanceof PortalError && e.field === "username") {
            setUsernameError(message);
            document.getElementById("profile-username")?.focus();
          } else {
            setFeedback({ kind: "error", text: message });
            announce();
          }
        } finally {
          setBusy(false);
        }
      }}
    >
      <h2>Your profile</h2>
      <TextField
        id="profile-username"
        name="username"
        label="YeneLoot username"
        defaultValue={profile.username}
        required
        minLength={3}
        maxLength={24}
        autoCapitalize="none"
        autoCorrect="off"
        spellCheck={false}
        hint="3–24 letters, numbers or underscores. We picked one for you when you signed up; change it any time."
        error={usernameError}
      />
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
          autoCapitalize="none"
          autoCorrect="off"
          spellCheck={false}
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
      <FeedbackMessage feedback={feedback} messageRef={ref} />
    </form>
  );
}

export type RecoveryState = "active" | "expired" | "none";

/** Everything on the Security page: password, email, and devices. */
export function SecuritySettings({
  recovery,
  email,
  pendingEmail,
  emailJustVerified,
}: {
  recovery: RecoveryState;
  email: string;
  pendingEmail: string;
  emailJustVerified: boolean;
}) {
  return (
    <div className="form-stack">
      {recovery === "active" && (
        <div className="auth-banner" role="status">
          <strong>Choose a new password</strong>
          <span>
            Your reset link worked. Enter a new password below; you don&apos;t
            need your old one. This works for the next 30 minutes.
          </span>
        </div>
      )}
      {recovery === "expired" && (
        <p className="error-notice" role="alert">
          That reset link is no longer active. Sign out and use Forgot password
          to get a new one, or enter your current password below.
        </p>
      )}
      {emailJustVerified && email && (
        <p className="notice" role="status">
          Your email is verified. You can now sign in with {email} and reset
          your password by email.
        </p>
      )}
      <SecurityForm recoveryActive={recovery === "active"} />
      <AccountEmailSection email={email} pendingEmail={pendingEmail} />
      <DevicesSection />
    </div>
  );
}

export function SecurityForm({
  recoveryActive = false,
}: {
  recoveryActive?: boolean;
}) {
  const router = useRouter();
  const [busy, setBusy] = useState(false),
    [feedback, setFeedback] = useState<Feedback>(null),
    [fieldErrors, setFieldErrors] = useState<Record<string, string>>({});
  const { ref, announce } = useAnnounce();
  const idFor: Record<string, string> = {
    currentPassword: "security-current-password",
    password: "security-new-password",
  };
  return (
    <form
      className="panel form-stack"
      method="post"
      onSubmit={async (e: FormEvent<HTMLFormElement>) => {
        e.preventDefault();
        const form = e.currentTarget,
          f = new FormData(form);
        setBusy(true);
        setFeedback(null);
        setFieldErrors({});
        try {
          await portalPost("/api/customer/auth", {
            action: "password",
            currentPassword: f.get("currentPassword") ?? "",
            password: f.get("password"),
          });
          form.reset();
          setFeedback({
            kind: "success",
            text: "Password updated. Other sessions have been signed out.",
          });
          announce();
          if (recoveryActive) {
            router.replace("/account/security");
            router.refresh();
          }
        } catch (e) {
          const message = e instanceof Error ? e.message : "Could not update";
          const field = e instanceof PortalError ? e.field : undefined;
          if (field && idFor[field]) {
            setFieldErrors({ [field]: message });
            document.getElementById(idFor[field])?.focus();
          } else {
            setFeedback({ kind: "error", text: message });
            announce();
          }
        } finally {
          setBusy(false);
        }
      }}
    >
      <h2>Change password</h2>
      {!recoveryActive && (
        <PasswordField
          id="security-current-password"
          name="currentPassword"
          label="Current password"
          noun="current password"
          autoComplete="current-password"
          enterKeyHint="next"
          maxLength={128}
          required
          error={fieldErrors.currentPassword}
        />
      )}
      <PasswordField
        id="security-new-password"
        name="password"
        label="New password"
        noun="new password"
        hint={PASSWORD_RULE_TEXT}
        autoComplete="new-password"
        enterKeyHint="go"
        minLength={MIN_PASSWORD_LENGTH}
        maxLength={128}
        required
        error={fieldErrors.password}
      />
      <Button type="submit" loading={busy} disabled={busy}>
        Update password
      </Button>
      <FeedbackMessage feedback={feedback} messageRef={ref} />
    </form>
  );
}

function AccountEmailSection({
  email,
  pendingEmail,
}: {
  email: string;
  pendingEmail: string;
}) {
  const router = useRouter();
  const [busy, setBusy] = useState(false),
    [feedback, setFeedback] = useState<Feedback>(null),
    [emailError, setEmailError] = useState(""),
    [value, setValue] = useState(""),
    [pending, setPending] = useState(pendingEmail);
  const { ref, announce } = useAnnounce();
  async function run(action: "add-email" | "resend-email") {
    setBusy(true);
    setFeedback(null);
    setEmailError("");
    try {
      const result = await portalPost("/api/customer/auth", {
        action,
        email: value,
      });
      if (action === "add-email" && !result.verified)
        setPending(value.trim().toLowerCase());
      setFeedback({ kind: "success", text: String(result.message) });
      announce();
      if (result.verified) router.refresh();
    } catch (e) {
      const message = e instanceof Error ? e.message : "Could not send";
      if (e instanceof PortalError && e.field === "email") {
        setEmailError(message);
        document.getElementById("security-email")?.focus();
      } else {
        setFeedback({ kind: "error", text: message });
        announce();
      }
    } finally {
      setBusy(false);
    }
  }
  return (
    <section
      className="panel form-stack"
      aria-labelledby="security-email-heading"
    >
      <h2 id="security-email-heading">Add or verify email</h2>
      {email ? (
        <p>
          Your email is <strong>{email}</strong>. You can sign in with it and
          use it to reset your password.
        </p>
      ) : (
        <p>
          Without an email you can&apos;t reset your password. Add one and
          we&apos;ll send a verification link. Your username and password keep
          working until you verify it.
        </p>
      )}
      {!email && pending && (
        <p>
          Waiting for you to verify <strong>{pending}</strong>. Open the link
          we sent, or send it again.
        </p>
      )}
      {!email && pending && (
        <Button
          type="button"
          variant="outline"
          loading={busy}
          disabled={busy}
          onClick={() => void run("resend-email")}
        >
          Resend verification email
        </Button>
      )}
      {!email && (
        <form
          className="form-stack"
          method="post"
          onSubmit={(e) => {
            e.preventDefault();
            void run("add-email");
          }}
        >
          <TextField
            id="security-email"
            name="email"
            label={pending ? "Use a different email" : "Email address"}
            type="email"
            inputMode="email"
            autoComplete="email"
            autoCapitalize="none"
            autoCorrect="off"
            spellCheck={false}
            enterKeyHint="go"
            maxLength={254}
            required
            value={value}
            onChange={(e) => {
              setValue(e.target.value);
              setEmailError("");
            }}
            error={emailError}
          />
          <Button type="submit" loading={busy} disabled={busy}>
            {pending ? "Send link to this email" : "Add email"}
          </Button>
        </form>
      )}
      <FeedbackMessage feedback={feedback} messageRef={ref} />
    </section>
  );
}

function DevicesSection() {
  const router = useRouter();
  const [busy, setBusy] = useState(false),
    [error, setError] = useState("");
  return (
    <section
      className="panel form-stack"
      aria-labelledby="security-devices-heading"
    >
      <h2 id="security-devices-heading">Signed-in devices</h2>
      <p>
        &ldquo;Sign out&rdquo; at the top only ends this device. Use this if you
        lost a phone or used a shared computer.
      </p>
      <Button
        variant="outline"
        loading={busy}
        disabled={busy}
        onClick={async () => {
          setBusy(true);
          setError("");
          try {
            await portalPost("/api/customer/auth", {
              action: "logout",
              all: true,
            });
            router.push("/account/login");
            router.refresh();
          } catch (e) {
            setError(
              e instanceof Error
                ? e.message
                : "Could not sign out. Please try again.",
            );
            setBusy(false);
          }
        }}
      >
        Sign out of all devices
      </Button>
      {error && (
        <p role="alert" className="error-notice">
          {error}
        </p>
      )}
    </section>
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
      method="post"
      onSubmit={async (e) => {
        e.preventDefault();
        const f = new FormData(e.currentTarget);
        setBusy(true);
        setError("");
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
          aria-required="true"
          rows={5}
          placeholder="Include your order number if you have one."
        />
      </label>
      <Button type="submit" loading={busy} disabled={busy}>
        {busy ? "Opening conversation…" : "Start support conversation"}
      </Button>
      {error && (
        <p role="alert" className="error-notice">
          {error}
        </p>
      )}
      <Link prefetch={false} href="/account/chats">
        View existing conversations
      </Link>
    </form>
  );
}
