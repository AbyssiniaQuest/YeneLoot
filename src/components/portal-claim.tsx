"use client";
import { useRef, useState } from "react";
import { useRouter } from "next/navigation";
import { portalPost } from "@/lib/client-fetch";
import { Button } from "./ui/button";
import "./auth-ui.css";
export function ClaimOrder({ next }: { next: string }) {
  const router = useRouter(),
    errorRef = useRef<HTMLParagraphElement>(null),
    [error, setError] = useState(""),
    [busy, setBusy] = useState(false);
  return (
    <section className="panel form-stack">
      <h1>Save this order to your account</h1>
      <p>
        You&apos;re signed in. Saving links this order to your account, so you
        can see payment instructions, chat with our team and track delivery
        from any device.
      </p>
      <Button
        loading={busy}
        disabled={busy}
        onClick={async () => {
          setBusy(true);
          setError("");
          try {
            // The next page shows the order if it is now on this account, and
            // the orders list with a notice if it is not.
            await portalPost("/api/customer/claim", {});
            router.push(next);
            router.refresh();
          } catch (e) {
            setError(
              e instanceof Error
                ? e.message
                : "Could not save this order. Please try again.",
            );
            setBusy(false);
            requestAnimationFrame(() => errorRef.current?.focus());
          }
        }}
      >
        Save this order to my account
      </Button>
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
    </section>
  );
}
