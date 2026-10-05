"use client";
import { useEffect, useState, useMemo, useRef } from "react";
import Link from "next/link";
import { useRouter } from "next/navigation";
import { Clock, AlertTriangle, XCircle, CheckCircle2, MessageSquare, Pencil, ImagePlus } from "lucide-react";
import type { PaymentView } from "@/server/portal-view";
import { etb, label } from "@/lib/utils";
import { Button } from "./ui/button";
import { CopyButton } from "./copyable-value";
import { portalPost } from "./portal-account";
import { canEditReference } from "@/lib/payment-edit";
import {
  Dialog,
  DialogContent,
  DialogTitle,
  DialogDescription,
  DialogTrigger,
} from "./ui/dialog";

export function PortalPayment({
  initial,
  demo,
}: {
  initial: PaymentView;
  demo: boolean;
}) {
  const router = useRouter();
  const [data, setData] = useState(initial);
  const [methodId, setMethodId] = useState(
    initial.paymentSession?.methodId || initial.methods[0]?.id || "",
  );
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState("");
  const [reference, setReference] = useState("");
  const [cancelOpen, setCancelOpen] = useState(false);
  const [cancelBusy, setCancelBusy] = useState(false);

  const endpoint = `/api/customer/orders/${initial.order.id}/payment`;
  const method = data.methods.find((m) => m.id === methodId);

  const sessionExpiresAt = data.paymentSession?.expiresAt
    ? Date.parse(data.paymentSession.expiresAt)
    : null;
  const sessionStartedAt = data.paymentSession?.startedAt
    ? Date.parse(data.paymentSession.startedAt)
    : null;

  const totalWindowMs = useMemo(() => {
    if (sessionExpiresAt && sessionStartedAt && sessionExpiresAt > sessionStartedAt) {
      return sessionExpiresAt - sessionStartedAt;
    }
    return (data.sessionDurationMinutes || 60) * 60 * 1000;
  }, [sessionExpiresAt, sessionStartedAt, data.sessionDurationMinutes]);

  const [now, setNow] = useState(() => Date.now());

  useEffect(() => {
    if (!sessionExpiresAt) return;
    const interval = setInterval(() => {
      setNow(Date.now());
    }, 1000);
    return () => clearInterval(interval);
  }, [sessionExpiresAt]);

  const timeLeftMs = sessionExpiresAt ? Math.max(0, sessionExpiresAt - now) : null;

  const isTimerExpired = timeLeftMs !== null && timeLeftMs <= 0;
  const sessionReady =
    data.paymentSession?.methodId === methodId &&
    !data.sessionExpired &&
    !isTimerExpired;
  const sessionExpired =
    (data.paymentSession?.methodId === methodId &&
      (data.sessionExpired || isTimerExpired)) ||
    (!data.paymentSession && data.sessionExpired);

  const paid = data.order.paymentStatus === "VERIFIED";
  const closed = ["CANCELLED", "FAILED", "REFUNDED", "COMPLETED"].includes(
    data.order.status,
  );
  const reviewing =
    data.verification &&
    !["FAILED", "REJECTED"].includes(data.verification.status);

  const isAutoVerified =
    data.verification?.status === "AUTO_VERIFIED_AWAITING_ADMIN" ||
    data.order.paymentStatus === "AUTO_VERIFIED_AWAITING_ADMIN";

  const isManualReview =
    Boolean(data.verification) &&
    [
      "MANUAL_REVIEW",
      "AMOUNT_MISMATCH",
      "RECEIVER_MISMATCH",
      "PROVIDER_UNAVAILABLE",
      "SUBMITTED",
      "VERIFYING",
    ].includes(data.verification!.status);

  // Auto-redirect immediately if verified
  useEffect(() => {
    if (isAutoVerified || paid) {
      router.replace(`/orders/${data.order.id}`);
    }
  }, [isAutoVerified, paid, data.order.id, router]);

  // Poll for background payment verification status updates
  useEffect(() => {
    if (paid || closed) return;
    let inFlight = false;
    const controller = new AbortController();
    const timer = setInterval(async () => {
      if (document.hidden || inFlight) return;
      inFlight = true;
      try {
        const r = await fetch(endpoint, {
          cache: "no-store",
          signal: controller.signal,
        });
        if (r.ok) setData(await r.json());
      } catch {
      } finally {
        inFlight = false;
      }
    }, 5000);
    return () => {
      clearInterval(timer);
      controller.abort();
    };
  }, [endpoint, paid, closed]);

  // Start payment session if not started
  useEffect(() => {
    if (
      !methodId ||
      paid ||
      closed ||
      reviewing ||
      data.paymentSession?.methodId === methodId
    )
      return;
    void portalPost(endpoint, { action: "start", paymentMethodId: methodId })
      .then(setData)
      .catch((cause) =>
        setError(
          cause instanceof Error ? cause.message : "Could not start payment",
        ),
      );
  }, [
    endpoint,
    methodId,
    paid,
    closed,
    reviewing,
    data.paymentSession?.methodId,
  ]);

  const formatCountdown = (ms: number) => {
    const totalSec = Math.floor(ms / 1000);
    const m = Math.floor(totalSec / 60);
    const s = totalSec % 60;
    return `${String(m).padStart(2, "0")}:${String(s).padStart(2, "0")}`;
  };

  const progressPercent =
    totalWindowMs > 0 && timeLeftMs !== null
      ? Math.min(100, Math.max(0, (timeLeftMs / totalWindowMs) * 100))
      : 0;

  const handleCancel = async () => {
    setCancelBusy(true);
    setError("");
    try {
      const res = await portalPost(endpoint, { action: "cancel" });
      setData(res);
      setCancelOpen(false);
    } catch (e) {
      setError(e instanceof Error ? e.message : "Could not cancel payment");
    } finally {
      setCancelBusy(false);
    }
  };

  // A corrected reference can be matched automatically right away.
  const afterReferenceEdit = (res: PaymentView) => {
    setData(res);
    if (
      res.verification?.status === "AUTO_VERIFIED_AWAITING_ADMIN" ||
      res.order?.paymentStatus === "AUTO_VERIFIED_AWAITING_ADMIN" ||
      res.order?.paymentStatus === "VERIFIED"
    )
      router.push(`/orders/${res.order.id}`);
  };

  return (
    <div className="portal-payment">
      <section className="panel form-stack">
        <span className="eyebrow">
          {data.items.length > 1
            ? "ONE PAYMENT FOR YOUR CART"
            : "ORDER PAYMENT"}
        </span>
        <h1>{paid ? "Payment verified" : "Complete your payment"}</h1>

        {/* When each Item Shop gift can arrive, or why it can't */}
        {data.deliveryNotices.map((n) => (
          <div
            key={n.orderId}
            className={`gift-delivery-notice ${n.level}`}
            role="status"
            data-testid="gift-delivery-notice"
          >
            {data.items.length > 1 && <strong>{n.productTitle}</strong>}
            <span>{n.message}</span>
          </div>
        ))}

        {/* Amount Box with 1-click copy */}
        <div className="portal-amount-box">
          <div>
            <span className="portal-amount-label">Total to transfer</span>
            <strong className="portal-total">{etb(data.total)}</strong>
          </div>
          <div className="portal-amount-action">
            <CopyButton value={String(data.total)} label="Copy amount" />
          </div>
        </div>

        {/* Payment Confirmation In Progress Banner */}
        {reviewing && !paid && !closed && (
          <div className="payment-confirming-banner" role="status">
            <div className="payment-confirming-header">
              <CheckCircle2 size={18} className="payment-confirming-icon" />
              <strong>We are confirming your payment</strong>
            </div>
            <p className="payment-confirming-text">
              We received your transaction reference. Our team is verifying your payment with the bank. The expiration countdown is stopped and your order stays open while we confirm it.
            </p>
          </div>
        )}

        {/* Live Countdown Timer Bar - ONLY shown BEFORE reference is submitted */}
        {data.paymentSession && !paid && !closed && !reviewing && (
          <div
            className={`payment-timer-box ${sessionExpired ? "payment-timer-expired" : ""}`}
            role="timer"
            aria-live="polite"
          >
            <div className="payment-timer-header">
              <span className="payment-timer-title">
                <Clock size={16} />
                {sessionExpired ? (
                  <strong>Payment window has expired</strong>
                ) : (
                  <span>
                    Payment window expires in{" "}
                    <strong>
                      {timeLeftMs !== null ? formatCountdown(timeLeftMs) : "..."}
                    </strong>
                  </span>
                )}
              </span>
              {!sessionExpired && timeLeftMs !== null && (
                <span className="payment-timer-digits">
                  {formatCountdown(timeLeftMs)}
                </span>
              )}
            </div>
            <div className="payment-timer-track">
              <div
                className={`payment-timer-fill ${progressPercent < 20 ? "urgent" : ""}`}
                style={{ width: `${sessionExpired ? 0 : progressPercent}%` }}
              />
            </div>
            {sessionExpired && (
              <p className="payment-timer-hint">
                The payment session has timed out. Please restart the window
                before sending funds.
              </p>
            )}
          </div>
        )}

        {/* Order and Customer Gaming Account Details */}
        <div className="portal-account-details">
          <h4>Order & Account Details</h4>
          {data.items.map((o) => {
            const identities =
              data.linkedIdentities?.filter((i) => i.orderId === o.id) ?? [];
            return (
              <div key={o.id} className="portal-identity-group">
                <div className="portal-identity-row product-title-row">
                  <Link
                    prefetch={false}
                    className="portal-order-link"
                    href={`/account/orders/${o.id}`}
                  >
                    <strong>{o.productTitle}</strong>
                    <small>({o.orderNumber})</small>
                  </Link>
                  <strong className="nowrap">{etb(o.total)}</strong>
                </div>
                {o.epicUsername && (
                  <div className="portal-identity-row">
                    <span className="text-muted">Epic Games Username:</span>
                    <strong>{o.epicUsername}</strong>
                  </div>
                )}
                {identities.map((id, idx) => (
                  <div key={idx} className="portal-identity-row">
                    <span className="text-muted">{id.platform}:</span>
                    <strong>{id.username}</strong>
                  </div>
                ))}
              </div>
            );
          })}
        </div>

        <p>
          Wait for your payment session to start, then transfer the exact total
          shown above. Admin approval is required before delivery.
        </p>

        {demo && (
          <p className="notice">
            Local development checkout. Do not transfer real money.
          </p>
        )}

        {isAutoVerified ? (
          <div className="payment-confirming-banner" role="status">
            <div className="payment-confirming-header">
              <CheckCircle2 size={18} className="payment-confirming-icon" />
              <strong>Payment Verified — Redirecting to Order Chat…</strong>
            </div>
            <p className="payment-confirming-text">
              Payment of {etb(data.total)} was automatically verified. Redirecting you to your order chat room…
            </p>
            <Link href={`/orders/${data.order.id}`} className="button button-primary" style={{ marginTop: 8 }}>
              Open Order Chat Now
            </Link>
          </div>
        ) : isManualReview ? (
          <div className="payment-manual-review-card" role="status">
            <div className="manual-review-header">
              <Clock size={20} className="manual-review-icon" />
              <h3>Payment Submitted — Waiting for Manual Review</h3>
            </div>
            <p className="manual-review-message">
              We received your transaction reference <strong>{data.verification?.reference}</strong>.
              It could not be automatically matched and has been forwarded to our admin team for verification.
            </p>
            {data.verification?.reason && (
              <p className="manual-review-reason">
                <small>{data.verification.reason}</small>
              </p>
            )}
            <div className="manual-review-actions">
              <Link
                href={`/orders/${data.order.id}`}
                className="button button-primary manual-review-chat-btn"
              >
                <MessageSquare size={16} />
                <span>Go to Order Chat</span>
              </Link>
              {canEditReference(data.verification?.status) && data.verification && (
                <ReferenceEditor
                  endpoint={endpoint}
                  methodId={data.paymentSession?.methodId || methodId}
                  current={data.verification.reference}
                  onUpdated={afterReferenceEdit}
                />
              )}
            </div>
            {data.chatOpen && data.conversationId && data.verification && (
              <ScreenshotUpload
                conversationId={data.conversationId}
                reference={data.verification.reference}
                chatHref={`/orders/${data.order.id}`}
              />
            )}
            <small className="manual-review-hint">
              You can also speak with support in the order chat while waiting.
            </small>
          </div>
        ) : data.verification ? (
          <div className="payment-review-card" role="status">
            <div className="payment-review-header">
              <Clock size={16} className="payment-review-icon" />
              <strong>{label(data.verification.status)}</strong>
            </div>
            <div className="payment-review-ref-box">
              <span className="payment-review-ref-label">Transaction Reference</span>
              <div className="payment-review-ref-row">
                <strong className="payment-review-ref-value">
                  {data.verification.reference}
                </strong>
                <CopyButton
                  value={data.verification.reference}
                  label="Copy reference"
                />
              </div>
            </div>
            {data.verification.reason && (
              <p className="payment-review-reason">{data.verification.reason}</p>
            )}
            <p className="payment-review-subtext">
              {paid
                ? "Your fulfillment conversations are now open."
                : "Your reference is saved. Our staff will confirm your funds shortly."}
            </p>
            {canEditReference(data.verification.status) && (
              <ReferenceEditor
                endpoint={endpoint}
                methodId={data.paymentSession?.methodId || methodId}
                current={data.verification.reference}
                onUpdated={afterReferenceEdit}
              />
            )}
          </div>
        ) : null}

        {paid ? (
          <Link
            className="button button-primary"
            href={`/orders/${data.order.id}`}
          >
            Open order & chat
          </Link>
        ) : closed ? (
          <div className="notice">
            <p>
              This order session is cancelled or closed. If you have already
              transferred money, please contact support immediately with your
              reference.
            </p>
            <Link prefetch={false} className="button button-outline" href="/cart">
              Return to Cart
            </Link>
          </div>
        ) : (
          !reviewing && (
            <form
              className="form-stack"
              onSubmit={async (e) => {
                e.preventDefault();
                setBusy(true);
                setError("");
                const trimmedRef = reference.trim().toUpperCase();
                if (!trimmedRef) {
                  setError("Please enter a valid transaction reference.");
                  setBusy(false);
                  return;
                }
                try {
                  const res = await portalPost(endpoint, {
                    paymentMethodId: methodId,
                    reference: trimmedRef,
                  });
                  setData(res);
                  if (
                    res.verification?.status === "AUTO_VERIFIED_AWAITING_ADMIN" ||
                    res.order?.paymentStatus === "AUTO_VERIFIED_AWAITING_ADMIN" ||
                    res.order?.paymentStatus === "VERIFIED"
                  ) {
                    router.push(`/orders/${res.order.id}`);
                    return;
                  }
                } catch (e) {
                  setError(e instanceof Error ? e.message : "Could not submit");
                } finally {
                  setBusy(false);
                }
              }}
            >
              <label>
                Payment method
                <select
                  value={methodId}
                  onChange={(e) => setMethodId(e.target.value)}
                  required
                >
                  {data.methods.map((m) => (
                    <option value={m.id} key={m.id}>
                      {m.name}
                    </option>
                  ))}
                </select>
              </label>

              {method && !sessionExpired ? (
                <div className="portal-receiver">
                  <h3>
                    {(data.paymentSession?.methodId === methodId
                      ? data.paymentSession.accountName
                      : null) || method.accountName}
                  </h3>
                  <div className="portal-actions">
                    <strong className="portal-account-id">
                      {(data.paymentSession?.methodId === methodId
                        ? data.paymentSession.accountIdentifier
                        : null) || method.accountIdentifier}
                    </strong>
                    <CopyButton
                      value={
                        (data.paymentSession?.methodId === methodId
                          ? data.paymentSession.accountIdentifier
                          : null) || method.accountIdentifier
                      }
                      label="Copy account"
                    />
                  </div>
                  <p className="preserve-lines">
                    {(data.paymentSession?.methodId === methodId
                      ? data.paymentSession.instructions
                      : null) || method.instructions}
                  </p>
                </div>
              ) : sessionExpired ? (
                <p>
                  This payment window has ended. Start a new window before transferring money.
                </p>
              ) : null}

              {sessionExpired && (
                <Button
                  type="button"
                  variant="outline"
                  onClick={async () => {
                    setError("");
                    try {
                      setData(
                        await portalPost(endpoint, {
                          action: "start",
                          paymentMethodId: methodId,
                        }),
                      );
                    } catch (cause) {
                      setError(
                        cause instanceof Error
                          ? cause.message
                          : "Could not restart payment window",
                      );
                    }
                  }}
                >
                  Start a new payment window
                </Button>
              )}

              <label>
                Transaction reference
                <input
                  name="reference"
                  value={reference}
                  onChange={(e) => setReference(e.target.value.toUpperCase())}
                  required
                  minLength={3}
                  maxLength={100}
                  autoComplete="off"
                  placeholder="e.g. CL123ABC or CBE reference"
                  style={{ textTransform: "uppercase" }}
                />
              </label>

              <Button
                type="submit"
                loading={busy} disabled={busy || !method || sessionExpired}
              >
                {busy ? "Checking payment…" : "I have paid · Submit reference"}
              </Button>
            </form>
          )
        )}

        {error && (
          <p role="alert" className="error-notice">
            {error}
          </p>
        )}

        {/* Cancellation Trigger & Dialog - hidden once reference is submitted */}
        {!paid && !closed && !reviewing && (
          <div className="portal-cancel-container">
            <Dialog open={cancelOpen} onOpenChange={setCancelOpen}>
              <DialogTrigger asChild>
                <button
                  type="button"
                  className="portal-cancel-trigger"
                  disabled={busy || cancelBusy}
                >
                  <XCircle size={15} />
                  Cancel this payment
                </button>
              </DialogTrigger>
              <DialogContent className="portal-cancel-modal">
                <div className="portal-dialog-header">
                  <AlertTriangle className="warning-icon" size={28} />
                  <DialogTitle>Cancel Payment</DialogTitle>
                </div>
                <DialogDescription className="portal-cancel-desc">
                  Are you sure you want to cancel this payment? If you have
                  already transferred money via Telebirr or CBE, please do not
                  cancel—submit your transaction reference to verify.
                </DialogDescription>
                <div className="portal-dialog-actions">
                  <Button
                    type="button"
                    variant="outline"
                    onClick={() => setCancelOpen(false)}
                    disabled={cancelBusy}
                  >
                    No, keep payment session
                  </Button>
                  <Button
                    type="button"
                    variant="destructive"
                    onClick={handleCancel}
                    disabled={cancelBusy}
                  >
                    {cancelBusy ? "Cancelling…" : "Yes, Cancel"}
                  </Button>
                </div>
              </DialogContent>
            </Dialog>
          </div>
        )}

        <Link prefetch={false} href="/account/support">
          Need help before paying? Contact support
        </Link>
      </section>
    </div>
  );
}

/** Lets the customer fix a mistyped reference while it still waits for a person. */
function ReferenceEditor({
  endpoint,
  methodId,
  current,
  onUpdated,
}: {
  endpoint: string;
  methodId: string;
  current: string;
  onUpdated: (view: PaymentView) => void;
}) {
  const [open, setOpen] = useState(false),
    [value, setValue] = useState(current),
    [busy, setBusy] = useState(false),
    [error, setError] = useState("");
  if (!open)
    return (
      <button
        type="button"
        className="button button-outline manual-review-edit-btn"
        onClick={() => {
          setValue(current);
          setError("");
          setOpen(true);
        }}
      >
        <Pencil size={14} />
        <span>Edit reference</span>
      </button>
    );
  return (
    <form
      className="form-stack manual-review-edit"
      onSubmit={async (e) => {
        e.preventDefault();
        const next = value.trim().toUpperCase();
        if (next.length < 3) {
          setError("Please enter a valid transaction reference.");
          return;
        }
        if (next === current) {
          setOpen(false);
          return;
        }
        setBusy(true);
        setError("");
        try {
          const res = await portalPost(endpoint, {
            paymentMethodId: methodId,
            reference: next,
          });
          setOpen(false);
          onUpdated(res as PaymentView);
        } catch (cause) {
          setError(
            cause instanceof Error ? cause.message : "Could not update the reference",
          );
        } finally {
          setBusy(false);
        }
      }}
    >
      <label>
        Correct transaction reference
        <input
          name="reference"
          value={value}
          onChange={(e) => setValue(e.target.value.toUpperCase())}
          required
          minLength={3}
          maxLength={100}
          autoComplete="off"
          style={{ textTransform: "uppercase" }}
        />
      </label>
      <div className="manual-review-edit-actions">
        <Button type="submit" loading={busy} disabled={busy}>
          {busy ? "Checking payment…" : "Save reference"}
        </Button>
        <Button
          type="button"
          variant="outline"
          disabled={busy}
          onClick={() => setOpen(false)}
        >
          Cancel
        </Button>
      </div>
      {error && (
        <p role="alert" className="error-notice">
          {error}
        </p>
      )}
    </form>
  );
}

/** Optional receipt photo, delivered as a normal image message in the order chat. */
function ScreenshotUpload({
  conversationId,
  reference,
  chatHref,
}: {
  conversationId: string;
  reference: string;
  chatHref: string;
}) {
  const [file, setFile] = useState<File | null>(null),
    [busy, setBusy] = useState(false),
    [error, setError] = useState(""),
    [sent, setSent] = useState(false);
  const input = useRef<HTMLInputElement>(null),
    // One id per chosen file, so a retry never posts the same picture twice.
    messageId = useRef(crypto.randomUUID());
  async function send() {
    if (!file) return;
    setBusy(true);
    setError("");
    const form = new FormData();
    form.set("body", `Payment screenshot for reference ${reference}`);
    form.set("clientMessageId", messageId.current);
    form.set("image", file);
    try {
      const response = await fetch(`/api/conversations/${conversationId}/messages`, {
        method: "POST",
        body: form,
      });
      const result = await response.json().catch(() => ({}));
      if (!response.ok)
        throw new Error(result.error || "Could not send the screenshot");
      setFile(null);
      if (input.current) input.current.value = "";
      messageId.current = crypto.randomUUID();
      setSent(true);
    } catch (cause) {
      setError(
        cause instanceof Error ? cause.message : "Could not send the screenshot",
      );
    } finally {
      setBusy(false);
    }
  }
  return (
    <div className="manual-review-screenshot">
      <strong>Payment screenshot (optional)</strong>
      <small>
        Add a photo of your receipt. It is sent to our team in your order chat.
      </small>
      <input
        ref={input}
        type="file"
        accept="image/jpeg,image/png,image/webp"
        aria-label="Payment screenshot"
        disabled={busy}
        onChange={(e) => {
          const chosen = e.target.files?.[0] ?? null;
          setSent(false);
          setError("");
          if (chosen && chosen.size > 5 * 1024 * 1024) {
            setError("Choose an image smaller than 5 MB");
            e.target.value = "";
            setFile(null);
            return;
          }
          messageId.current = crypto.randomUUID();
          setFile(chosen);
        }}
      />
      {file && (
        <Button
          type="button"
          variant="outline"
          loading={busy}
          disabled={busy}
          onClick={() => void send()}
        >
          <ImagePlus size={15} />
          {busy ? "Sending…" : "Send screenshot to our team"}
        </Button>
      )}
      {sent && (
        <p className="notice" role="status">
          Screenshot sent to our team.{" "}
          <Link prefetch={false} href={chatHref}>
            Open order chat
          </Link>
        </p>
      )}
      {error && (
        <p role="alert" className="error-notice">
          {error}
        </p>
      )}
    </div>
  );
}
