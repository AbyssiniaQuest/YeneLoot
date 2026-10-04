"use client";
import Link from "next/link";
import { useSyncExternalStore } from "react";
import { CircleUserRound } from "lucide-react";
import "./auth-ui.css";

// "yl-signed-in" is a readable hint cookie set at sign-in and cleared at
// sign-out. It only decides which label to show; it grants nothing.
const subscribe = () => () => {};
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
