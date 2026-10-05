"use client";
import { useState } from "react";
import { useRouter } from "next/navigation";
import Link from "next/link";
import {
  CheckCircle2,
  XCircle,
  AlertTriangle,
  Clock,
  ShieldCheck,
  Send,
  UserCheck,
  CreditCard,
  ChevronDown,
  Check,
  X,
} from "lucide-react";
import { toast } from "sonner";
import type { PaymentVerification } from "@/lib/portal-types";
import { Button } from "./ui/button";
import { CopyButton } from "./copyable-value";
import { portalPost } from "./portal-account";
import { etb, label } from "@/lib/utils";

export function PaymentReview({
  payment: p,
}: {
  payment: PaymentVerification & {
    methodName: string;
    orderNumber?: string;
    customerUsername?: string;
  };
}) {
  const router = useRouter(),
    [busy, setBusy] = useState(false),
    [message, setMessage] = useState("");

  const isAutoVerified = p.status === "AUTO_VERIFIED_AWAITING_ADMIN";
  const isVerified = p.status === "VERIFIED";
  const isRejected = p.status === "REJECTED";
  const isDuplicate = p.status === "DUPLICATE_REFERENCE";
  const isVerifying = p.adapter === "VERIFY_ET" && ["SUBMITTED", "VERIFYING"].includes(p.status);

  const getBadgeClass = () => {
    if (isVerified) return "status-badge status-badge-green";
    if (isAutoVerified) return "status-badge status-badge-yellow";
    if (isRejected || isDuplicate || p.status === "FAILED") return "status-badge status-badge-red";
    if (isVerifying || p.status === "SUBMITTED") return "status-badge status-badge-blue";
    return "status-badge status-badge-gray";
  };

  return (
    <div className="admin-payment-card panel">
      {/* Top Header */}
      <div className="payment-card-header">
        <div className="payment-ref-group">
          <span className="payment-ref-label">Reference</span>
          <div className="payment-ref-value">
            <code>{p.transactionReference}</code>
            <CopyButton value={p.transactionReference} label="Copy ref" />
          </div>
        </div>
        <div className="payment-status-group">
          <span className={getBadgeClass()}>
            {isAutoVerified ? "⚡ AUTO-VERIFIED (PENDING APPROVAL)" : label(p.status)}
          </span>
          <span className="payment-timestamp">
            <Clock size={12} />
            {new Date(p.submittedAt).toLocaleString("en-US", {
              month: "short",
              day: "numeric",
              hour: "2-digit",
              minute: "2-digit",
            })}
          </span>
        </div>
      </div>

      {/* Auto-verification Banner */}
      {isAutoVerified && (
        <div className="payment-auto-banner">
          <ShieldCheck size={18} />
          <div>
            <strong>Automated Bank Match Passed</strong>
            <p>Amounts, receiving account, and unique reference matched in provider check.</p>
          </div>
        </div>
      )}

      {/* Warnings & Reason for Manual Review */}
      {p.failureReason && (
        <div className="payment-warning-banner">
          <AlertTriangle size={18} />
          <div>
            <strong>Review Note</strong>
            <p>{p.failureReason}</p>
          </div>
        </div>
      )}

      {/* The name on the receipt: staff compare it with the customer before approving */}
      <div className="payment-warning-banner" data-testid="payment-sender">
        <CreditCard size={18} />
        <div>
          <span className="stat-label">Receipt sender (who paid)</span>
          <strong style={{ display: "block", fontSize: "1.25rem", lineHeight: 1.3 }}>
            {p.senderName || "Not shown on the receipt"}
          </strong>
          <p>
            Customer account: <strong>{p.customerUsername || "Customer"}</strong>
            {p.bank ? ` · Bank: ${p.bank}` : ""}. Make sure the two names match
            before approving.
          </p>
        </div>
      </div>

      {/* Primary Key Operational Info (Clean 4-card grid) */}
      <div className="payment-summary-grid">
        <div className="payment-stat-box">
          <span className="stat-label">Amount</span>
          <strong className="stat-value">{etb(p.expectedAmountEtb)}</strong>
          {p.verifiedAmountEtb !== null && p.verifiedAmountEtb !== p.expectedAmountEtb && (
            <small className="stat-alert">Reported: {etb(p.verifiedAmountEtb)}</small>
          )}
        </div>

        <div className="payment-stat-box">
          <span className="stat-label">Payment Method</span>
          <strong className="stat-value-sub">
            <CreditCard size={15} />
            {p.methodName}
          </strong>
          <small className="stat-note">Receiver: {p.expectedReceiver}</small>
        </div>

        <div className="payment-stat-box">
          <span className="stat-label">Customer & Order</span>
          <div className="stat-links">
            <strong className="stat-value-sub">
              {p.customerUsername || "Customer"}
            </strong>
            {p.orderNumber && (
              <Link prefetch={false} href={`/admin/orders/${p.orderId}`} className="order-link-pill">
                Order #{p.orderNumber} ↗
              </Link>
            )}
          </div>
        </div>

        <div className="payment-stat-box">
          <span className="stat-label">Sender Details</span>
          <strong className="stat-value-sub">
            {p.senderName || "Direct transfer"}
          </strong>
          {p.bank && <small className="stat-note">Bank: {p.bank}</small>}
        </div>
      </div>

      {/* 1-Click Action Controls */}
      {!isVerified && !isRejected && (
        <form
          className="payment-actions-container form-stack"
          onSubmit={async (e) => {
            e.preventDefault();
            const submitter = (e.nativeEvent as SubmitEvent).submitter;
            const isApproval = submitter?.getAttribute("value") === "approve";
            const f = new FormData(e.currentTarget);
            const confirmed = f.get("confirmed") === "on";
            const note =
              (f.get("note") as string)?.trim() ||
              (isApproval ? "Payment approved by admin" : "Payment rejected by admin");
            setBusy(true);
            setMessage("");
            try {
              await portalPost("/api/admin/portal", {
                action: "review-payment",
                verificationId: p.id,
                approved: isApproval,
                confirmed: confirmed || isApproval,
                note,
              });
              setMessage("Payment review saved");
              router.refresh();
            } catch (err) {
              setMessage(err instanceof Error ? err.message : "Review failed");
            } finally {
              setBusy(false);
            }
          }}
        >
          <label className="payment-note-label">
            <span>Verification details or rejection reason</span>
            <input
              name="note"
              placeholder="Optional check notes or rejection reason (e.g. Checked CBE account)"
            />
          </label>

          <label className="checkbox-row payment-confirm-row">
            <input type="checkbox" name="confirmed" defaultChecked />
            <span>
              I checked the transaction status, receiver, currency, exact amount,
              date and whether it was already used.
            </span>
          </label>

          <div className="payment-action-buttons">
            {!isDuplicate && (
              <Button
                type="submit"
                name="decision"
                value="approve"
                className="button-success"
                loading={busy} disabled={busy}
              >
                <CheckCircle2 size={16} />
                Approve payment
              </Button>
            )}
            <Button
              type="submit"
              name="decision"
              value="reject"
              variant="destructive"
              loading={busy} disabled={busy}
            >
              <XCircle size={16} />
              Reject payment
            </Button>
          </div>
        </form>
      )}

      {message && (
        <p className="notice" role="status">
          {message}
        </p>
      )}

      {/* Collapsible Technical Diagnostics (Cleanly hidden away unless needed) */}
      <details className="portal-tech-details">
        <summary>
          <span>Technical Diagnostics & Audit Data</span>
          <ChevronDown size={14} className="details-chevron" />
        </summary>
        <div className="tech-details-body">
          <div className="tech-row">
            <span>Verification Adapter:</span>
            <code>{p.adapter}</code>
          </div>
          <div className="tech-row">
            <span>Provider Request ID:</span>
            <code>{p.providerRequestId || "None"}</code>
          </div>
          <div className="tech-row">
            <span>Settlement Confidence:</span>
            <span>{p.settlementConfidence || "N/A"}</span>
          </div>
          <div className="tech-row">
            <span>Duplicate Check:</span>
            <span>{isDuplicate ? "Duplicate Detected" : "Unique Reference"}</span>
          </div>
          <div className="tech-row">
            <span>Payment Session Started:</span>
            <span>{p.paymentStartedAt ? new Date(p.paymentStartedAt).toLocaleString() : "N/A"}</span>
          </div>
          <div className="tech-row">
            <span>Payment Session Expires:</span>
            <span>{p.paymentExpiresAt ? new Date(p.paymentExpiresAt).toLocaleString() : "N/A"}</span>
          </div>
        </div>
      </details>
    </div>
  );
}

export function ConversationTools({
  conversationId,
  orderId,
  assignedStaffId,
  assignedStaffName,
  currentStaffId,
  canTakeOver,
  deliveryBlockReason,
  images,
}: {
  conversationId: string;
  orderId: string | null;
  assignedStaffId: string | null;
  assignedStaffName: string | null;
  currentStaffId: string;
  canTakeOver: boolean;
  deliveryBlockReason: string | null;
  images: { id: string; name: string }[];
}) {
  const router = useRouter(),
    [busy, setBusy] = useState(false),
    [message, setMessage] = useState(""),
    [deliveryKey, setDeliveryKey] = useState(() => crypto.randomUUID()),
    [deliveryType, setDeliveryType] = useState("GAME_CODE"),
    [deliveryTitle, setDeliveryTitle] = useState("Game Activation Code"),
    [instructions, setInstructions] = useState(
      "Thank you for your order! Follow the instructions below to redeem your purchase.",
    );

  async function run(data: Record<string, unknown>) {
    setBusy(true);
    setMessage("");
    try {
      await portalPost("/api/admin/portal", data);
      setMessage("Saved successfully");
      router.refresh();
      return true;
    } catch (e) {
      setMessage(e instanceof Error ? e.message : "Could not save");
      return false;
    } finally {
      setBusy(false);
    }
  }

  const isAssignedToMe = assignedStaffId === currentStaffId;

  return (
    <div className="portal-tools form-stack">
      {/* Staff Handler Card */}
      <section className="panel chat-staff-card">
        <div className="chat-staff-header">
          <UserCheck size={18} />
          <div>
            <span className="chat-staff-label">Staff Handling</span>
            <strong>
              {!assignedStaffId
                ? "Unassigned"
                : isAssignedToMe
                  ? "Assigned to You"
                  : assignedStaffName || "Another staff member"}
            </strong>
          </div>
        </div>
        {(!assignedStaffId || (!isAssignedToMe && canTakeOver)) && (
          <Button
            variant="outline"
            loading={busy} disabled={busy}
            onClick={() =>
              void run({ action: "assign", conversationId, staffId: currentStaffId })
            }
          >
            {assignedStaffId ? "Take Over Chat" : "Assign to Me"}
          </Button>
        )}
      </section>

      {/* Delivery / Fulfillment Card */}
      {orderId && (
        deliveryBlockReason ? (
          <section className="panel delivery-blocked-card">
            <div className="delivery-block-header">
              <AlertTriangle size={18} />
              <strong>Delivery Waiting</strong>
            </div>
            <p className="delivery-block-text">{deliveryBlockReason}</p>
            <Link
              prefetch={false}
              className="button button-outline"
              href={`/admin/orders/${orderId}`}
            >
              Open Order Details ↗
            </Link>
          </section>
        ) : (
          <details className="panel delivery-form-card">
            <summary className="delivery-form-header cursor-pointer">
              <Send size={18} />
              <span>Send delivery</span>
            </summary>
            <form
              className="form-stack"
              onSubmit={async (e) => {
                e.preventDefault();
                const form = e.currentTarget,
                  f = new FormData(form);
                if (
                  await run({
                    action: "delivery",
                    conversationId,
                    title: f.get("title"),
                    instructions: f.get("instructions"),
                    code: f.get("code"),
                    attachmentId: f.get("attachmentId") || null,
                    deliveryType: f.get("deliveryType"),
                    clientMessageId: deliveryKey,
                  })
                ) {
                  form.reset();
                  setDeliveryKey(crypto.randomUUID());
                  setMessage("Delivery sent to customer!");
                }
              }}
            >
              <label>
                Delivery Type
                <select
                  name="deliveryType"
                  value={deliveryType}
                  onChange={(e) => {
                    const t = e.target.value;
                    setDeliveryType(t);
                    if (t === "GAME_CODE") setDeliveryTitle("Game Activation Code");
                    else if (t === "FORTNITE_GIFT") setDeliveryTitle("Fortnite Item Gifted");
                    else if (t === "VBUCKS_SERVICE") setDeliveryTitle("V-Bucks Delivery Confirmed");
                    else if (t === "DIGITAL_ITEM") setDeliveryTitle("Digital Item Delivered");
                  }}
                >
                  <option value="GAME_CODE">Game Activation Code</option>
                  <option value="FORTNITE_GIFT">Fortnite Item Gift</option>
                  <option value="VBUCKS_SERVICE">V-Bucks Service</option>
                  <option value="DIGITAL_ITEM">Digital Item</option>
                  <option value="INSTRUCTIONS">Instructions / Guide</option>
                </select>
              </label>

              <label>
                Delivery Title
                <input
                  name="title"
                  value={deliveryTitle}
                  onChange={(e) => setDeliveryTitle(e.target.value)}
                  required
                  maxLength={120}
                />
              </label>

              <label>
                Customer instructions
                <textarea
                  name="instructions"
                  value={instructions}
                  onChange={(e) => setInstructions(e.target.value)}
                  required
                  maxLength={8000}
                  rows={3}
                />
              </label>

              <label>
                Private code (optional)
                <input
                  name="code"
                  maxLength={2000}
                  autoComplete="off"
                  placeholder="e.g. XXXX-YYYY-ZZZZ"
                  className="font-mono"
                />
                <small className="muted">
                  Codes are encrypted at rest and revealed only on customer request.
                </small>
              </label>

              <label>
                Delivery image (optional)
                <select name="attachmentId">
                  <option value="">No screenshot</option>
                  {images.map((img) => (
                    <option key={img.id} value={img.id}>
                      {img.name}
                    </option>
                  ))}
                </select>
              </label>

              <Button type="submit" className="button-primary" loading={busy} disabled={busy}>
                <Send size={15} />
                Send Delivery to Customer
              </Button>
            </form>
          </details>
        )
      )}

      {message && (
        <p className="notice" role="status">
          {message}
        </p>
      )}
    </div>
  );
}

/**
 * Approve or reject a payment from the order chat with one tap on an icon. It
 * runs the same review as the Payments page (the same server rules and the
 * same record), so the order, the payment list and the overview stay in step.
 */
export function PaymentQuickReview({
  verificationId,
  status,
  reference,
  amount,
  sender,
  source = "the order chat",
}: {
  verificationId: string;
  status: string;
  reference: string;
  amount: number;
  sender: string | null;
  /** Where the decision was made, recorded in the payment history. */
  source?: string;
}) {
  const router = useRouter(),
    [busy, setBusy] = useState(false),
    [asking, setAsking] = useState<"approve" | "reject" | null>(null),
    [reason, setReason] = useState("");
  // A reference already used by another order can never be approved.
  const canApprove = status !== "DUPLICATE_REFERENCE";
  async function decide(approved: boolean) {
    setBusy(true);
    try {
      await portalPost("/api/admin/portal", {
        action: "review-payment",
        verificationId,
        approved,
        confirmed: true,
        note:
          reason.trim() ||
          (approved
            ? `Payment approved from ${source}`
            : `Payment rejected from ${source}`),
      });
      toast.success(approved ? "Payment approved" : "Payment rejected");
      setAsking(null);
      setReason("");
      router.refresh();
    } catch (e) {
      toast.error(e instanceof Error ? e.message : "Review failed");
    } finally {
      setBusy(false);
    }
  }
  return (
    <>
      <span className="payment-quick">
        {canApprove && (
          <button
            type="button"
            className="payment-quick-btn approve"
            title="Approve payment"
            aria-label="Approve payment"
            disabled={busy}
            onClick={() => setAsking(asking === "approve" ? null : "approve")}
          >
            <Check size={16} />
          </button>
        )}
        <button
          type="button"
          className="payment-quick-btn reject"
          title="Reject payment"
          aria-label="Reject payment"
          disabled={busy}
          onClick={() => setAsking(asking === "reject" ? null : "reject")}
        >
          <X size={16} />
        </button>
      </span>
      {asking && (
        <div className="payment-quick-confirm" role="group" aria-label="Confirm payment decision">
          <span>
            {asking === "approve" ? "Approve" : "Reject"} <strong>{etb(amount)}</strong>{" "}
            · ref <code>{reference}</code>
            {sender ? <> · sender <strong>{sender}</strong></> : null}?
          </span>
          {asking === "approve" && (
            <small className="muted">
              I checked the receipt, receiver, amount and that the sender name
              matches the customer.
            </small>
          )}
          <input
            value={reason}
            onChange={(e) => setReason(e.target.value)}
            placeholder={asking === "approve" ? "Optional note" : "Reason (optional)"}
            maxLength={500}
            aria-label="Note"
          />
          <div className="payment-quick-actions">
            <Button
              type="button"
              className={asking === "approve" ? "button-success" : undefined}
              variant={asking === "reject" ? "destructive" : undefined}
              loading={busy}
              disabled={busy}
              onClick={() => void decide(asking === "approve")}
            >
              {asking === "approve" ? "Confirm approve" : "Confirm reject"}
            </Button>
            <Button type="button" variant="outline" disabled={busy} onClick={() => setAsking(null)}>
              Cancel
            </Button>
          </div>
        </div>
      )}
    </>
  );
}
