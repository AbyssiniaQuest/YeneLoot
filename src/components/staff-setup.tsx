"use client";
import { createBrowserClient } from "@supabase/ssr";
import { useState } from "react";
import { useRouter } from "next/navigation";
import { Button } from "./ui/button";
export function StaffSetup() {
  const [error, setError] = useState(""),
    [busy, setBusy] = useState(false),
    router = useRouter();
  return (
    <form
      className="form-stack"
      onSubmit={async (e) => {
        e.preventDefault();
        setBusy(true);
        try {
          if (
            !process.env.NEXT_PUBLIC_SUPABASE_URL ||
            !process.env.NEXT_PUBLIC_SUPABASE_ANON_KEY
          )
            throw new Error("Supabase Auth is not configured");
          const form = new FormData(e.currentTarget),
            password = String(form.get("password"));
          if (password.length < 12)
            throw new Error("Use at least 12 characters");
          const client = createBrowserClient(
            process.env.NEXT_PUBLIC_SUPABASE_URL,
            process.env.NEXT_PUBLIC_SUPABASE_ANON_KEY,
          );
          const hash = new URLSearchParams(window.location.hash.slice(1)),
            code = new URLSearchParams(window.location.search).get("code");
          if (hash.get("access_token") && hash.get("refresh_token")) {
            const { error } = await client.auth.setSession({
              access_token: hash.get("access_token")!,
              refresh_token: hash.get("refresh_token")!,
            });
            if (error) throw error;
            history.replaceState(null, "", "/admin/setup");
          } else if (code) {
            const { error } = await client.auth.exchangeCodeForSession(code);
            if (error) throw error;
            history.replaceState(null, "", "/admin/setup");
          }
          const { error } = await client.auth.updateUser({ password });
          if (error) throw error;
          router.replace("/admin");
          router.refresh();
        } catch (e) {
          setError(e instanceof Error ? e.message : "Setup failed");
        } finally {
          setBusy(false);
        }
      }}
    >
      <label>
        New staff password
        <input
          name="password"
          type="password"
          autoComplete="new-password"
          minLength={12}
          required
        />
      </label>
      {error && (
        <p role="alert" className="error-notice">
          {error}
        </p>
      )}
      <Button loading={busy} disabled={busy} type="submit">
        Set password and continue
      </Button>
    </form>
  );
}
