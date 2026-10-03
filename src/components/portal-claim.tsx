"use client";
import { useState } from "react";
import { useRouter } from "next/navigation";
import { portalPost } from "./portal-account";
import { Button } from "./ui/button";
export function ClaimOrder({ next }: { next: string }) {
  const router = useRouter(),
    [error, setError] = useState(""),
    [busy, setBusy] = useState(false);
  return (
    <section className="panel form-stack">
      <h1>Save this order to your account</h1>
      <p>
        Continue to payment and keep the order conversation in your account.
      </p>
      <Button
        loading={busy} disabled={busy}
        onClick={async () => {
          setBusy(true);
          try {
            await portalPost("/api/customer/claim", {});
            router.push(next);
            router.refresh();
          } catch (e) {
            setError(e instanceof Error ? e.message : "Could not claim order");
          } finally {
            setBusy(false);
          }
        }}
      >
        Continue with this account
      </Button>
      {error && <p role="alert">{error}</p>}
    </section>
  );
}
