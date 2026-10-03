"use client";

import { useEffect, useState } from "react";
import { useRouter } from "next/navigation";
import { Loader2 } from "lucide-react";
import { useCart } from "@/components/cart";

const INTENT_KEY = "yeneloot-vbucks-buy-intent";
type BuyIntent = {
  packageId: string;
  expectedTotal: number;
  idempotencyKey: string;
  expiresAt: number;
};

export function VbucksBuyButton({
  packageId,
  expectedTotal,
}: {
  packageId: string;
  expectedTotal: number;
}) {
  const router = useRouter();
  const cart = useCart();
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState("");

  async function purchase(intent: BuyIntent, resumed = false) {
    if (busy) return;
    setBusy(true);
    setError("");
    try {
      const response = await fetch("/api/vbucks/purchase", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({
          packageId: intent.packageId,
          expectedTotal: intent.expectedTotal,
          idempotencyKey: intent.idempotencyKey,
        }),
      });
      if (response.status === 401) {
        if (resumed) throw new Error("Please sign in and press Buy again.");
        sessionStorage.setItem(INTENT_KEY, JSON.stringify(intent));
        router.push(`/account/login?next=${encodeURIComponent(`/fortnite/vbucks/${encodeURIComponent(packageId)}`)}`);
        return;
      }
      const result = await response.json();
      if (!response.ok) throw new Error(result.error || "Unable to start this purchase");
      sessionStorage.removeItem(INTENT_KEY);
      cart.remove({ type: "VBUCKS_SERVICE", productId: packageId });
      router.push(result.nextUrl);
    } catch (cause) {
      setError(cause instanceof Error ? cause.message : "Unable to start this purchase");
    } finally {
      setBusy(false);
    }
  }

  useEffect(() => {
    const saved = sessionStorage.getItem(INTENT_KEY);
    if (!saved) return;
    sessionStorage.removeItem(INTENT_KEY);
    try {
      const intent = JSON.parse(saved) as BuyIntent;
      if (intent.packageId === packageId && intent.expiresAt > Date.now())
        queueMicrotask(() => void purchase(intent, true));
    } catch {
      // Ignore an old or invalid interrupted purchase.
    }
    // Resume once after returning from sign-in.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [packageId]);

  return (
    <div>
      <button className="button button-primary" type="button" disabled={busy} aria-busy={busy || undefined}
        onClick={() => void purchase({ packageId, expectedTotal,
          idempotencyKey: crypto.randomUUID(), expiresAt: Date.now() + 15 * 60000 })}>
        {busy && <Loader2 size={16} className="button-spinner" aria-hidden="true" />}
        {busy ? "Opening payment…" : "Buy now"}
      </button>
      {error && <p className="field-error" role="alert">{error}</p>}
    </div>
  );
}
