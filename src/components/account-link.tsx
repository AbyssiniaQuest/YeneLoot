"use client";
import Link from "next/link";
import { useEffect, useSyncExternalStore } from "react";
import { CircleUserRound } from "lucide-react";
import "./auth-ui.css";

// "yl-signed-in" is a readable hint cookie set at sign-in and cleared at
// sign-out. It only decides which label to show; it grants nothing.
const HINT_EVENT = "yl-signed-in-hint";
const subscribe = (onChange: () => void) => {
  window.addEventListener(HINT_EVENT, onChange);
  return () => window.removeEventListener(HINT_EVENT, onChange);
};
const readHint = () => {
  try {
    return document.cookie
      .split("; ")
      .some((cookie) => cookie.startsWith("yl-signed-in="));
  } catch {
    return false;
  }
};

export function AccountLink() {
  const signedIn = useSyncExternalStore(subscribe, readHint, () => false);
  return (
    <Link
      prefetch
      className={`portal-account-link${signedIn ? "" : " has-label"}`}
      href="/account"
      aria-label={signedIn ? "Account" : undefined}
      title={signedIn ? "Account" : "Sign in"}
    >
      <CircleUserRound size={23} aria-hidden="true" />
      {!signedIn && <span className="portal-account-label">Sign in</span>}
    </Link>
  );
}

/**
 * The account pages know for certain whether this browser is signed in (the
 * server checked the real session). They use that to repair the hint cookie:
 * a customer with a session from before the hint existed, or one started
 * another way, would otherwise see "Sign in" in the header while signed in.
 */
export function SessionHintSync({ signedIn }: { signedIn: boolean }) {
  useEffect(() => {
    try {
      if (readHint() === signedIn) return;
      const secure = location.protocol === "https:" ? "; Secure" : "";
      document.cookie = signedIn
        ? `yl-signed-in=1; Path=/; Max-Age=${30 * 24 * 60 * 60}; SameSite=Lax${secure}`
        : `yl-signed-in=; Path=/; Max-Age=0; SameSite=Lax${secure}`;
      window.dispatchEvent(new Event(HINT_EVENT));
    } catch {
      // The hint only picks a label; the session itself is unaffected.
    }
  }, [signedIn]);
  return null;
}
