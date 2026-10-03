"use client";
import { useState } from "react";
import { useRouter } from "next/navigation";
import { Button } from "./ui/button";
import { adminPost } from "./admin-forms";
export function LoginForm() {
  const [error, setError] = useState(""),
    [busy, setBusy] = useState(false),
    router = useRouter();
  return (
    <form
      className="form-stack"
      onSubmit={async (e) => {
        e.preventDefault();
        setBusy(true);
        setError("");
        try {
          await adminPost(
            "/api/auth/login",
            Object.fromEntries(new FormData(e.currentTarget)),
          );
          router.replace("/admin");
          router.refresh();
        } catch (e) {
          setError(e instanceof Error ? e.message : "Sign in failed");
        } finally {
          setBusy(false);
        }
      }}
    >
      <label>
        Administrator email
        <input type="email" name="email" autoComplete="username" required />
      </label>
      <label>
        Administrator password
        <input
          type="password"
          name="password"
          autoComplete="current-password"
          required
        />
      </label>
      {error && (
        <p className="error-notice" role="alert">
          {error}
        </p>
      )}
      <Button loading={busy} disabled={busy} type="submit">
        {busy ? "Signing in…" : "Sign in to admin"}
      </Button>
    </form>
  );
}
