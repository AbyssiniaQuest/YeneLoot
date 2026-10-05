"use client";

import { useState, useEffect } from "react";
import Link from "next/link";
import { useRouter } from "next/navigation";
import { toast } from "sonner";
import { Plus, ExternalLink, CheckCircle, RefreshCw } from "lucide-react";
import {
  Dialog,
  DialogContent,
  DialogTitle,
  DialogDescription,
  DialogTrigger,
} from "./ui/dialog";
import { Button } from "./ui/button";
import type { AccountGiftingQuota } from "@/lib/epic-workflow";
import type { SellerAccount } from "@/lib/types";

export function EpicBotStatusCard() {
  const [testing, setTesting] = useState(false);
  const [status, setStatus] = useState<{
    isConfigured: boolean;
    botUsername: string;
    accountId: string | null;
    hasActiveToken: boolean;
    tokenExpiresInMinutes: number | null;
  } | null>(null);
  const [testResult, setTestResult] = useState<{
    ok: boolean;
    botUsername?: string;
    accountId?: string;
    friendsCount?: number;
    incomingCount?: number;
    connectedAt?: string;
    message?: string;
    error?: string;
  } | null>(null);

  useEffect(() => {
    let active = true;
    fetch("/api/admin/epic-bot", { cache: "no-store" })
      .then((res) => (res.ok ? res.json() : null))
      .then((data) => {
        if (active && data) setStatus(data);
      })
      .catch(() => {});
    return () => {
      active = false;
    };
  }, []);

  async function handleTestConnection() {
    setTesting(true);
    setTestResult(null);
    try {
      const res = await fetch("/api/admin/epic-bot", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        cache: "no-store",
      });
      const data = await res.json();
      if (!res.ok || !data.ok) {
        throw new Error(data.error || "Connection test failed");
      }
      setTestResult(data);
      toast.success("Epic account connected successfully!");
      if (data.ok) {
        setStatus((prev) => ({
          isConfigured: true,
          botUsername: data.botUsername || prev?.botUsername || "Epic account",
          accountId: data.accountId || prev?.accountId || null,
          hasActiveToken: true,
          tokenExpiresInMinutes: 480,
        }));
      }
    } catch (e) {
      const msg = e instanceof Error ? e.message : "Connection failed";
      setTestResult({ ok: false, error: msg });
      toast.error(msg);
    } finally {
      setTesting(false);
    }
  }

  const isOnline =
    status?.isConfigured && (testResult?.ok ?? status?.hasActiveToken);

  return (
    <article className="panel epic-bot-status-panel">
      <div className="source-row">
        <div>
          <span className="eyebrow">EPIC GAMES OAUTH2 CLIENT</span>
          <h2 style={{ margin: "4px 0 0" }}>Live Epic Account Connection</h2>
        </div>
        <div style={{ display: "flex", gap: "8px", alignItems: "center" }}>
          <span
            className={`status-badge ${
              isOnline
                ? "status-verified"
                : status?.isConfigured
                  ? "status-pending"
                  : "status-failed"
            }`}
          >
            {isOnline
              ? "● LIVE ONLINE"
              : status?.isConfigured
                ? "● CONFIGURED"
                : "● NOT CONFIGURED"}
          </span>
          <button
            type="button"
            className="action-link"
            disabled={testing}
            onClick={handleTestConnection}
            style={{ cursor: testing ? "wait" : "pointer" }}
          >
            {testing ? "Testing..." : "Test Epic Connection"}
          </button>
        </div>
      </div>

      <div className="account-metrics" style={{ marginTop: "12px" }}>
        <div>
          <small>Epic account username</small>
          <strong style={{ fontSize: "1.1rem" }}>
            {status?.botUsername || "Not configured"}
          </strong>
        </div>
        <div>
          <small>Device Auth Account</small>
          <strong style={{ fontSize: "1.1rem" }}>
            {status?.accountId || "None"}
          </strong>
        </div>
        <div>
          <small>48h Friendship Daemon</small>
          <strong style={{ fontSize: "1.1rem", color: "#10b981" }}>
            Self-Healing Active
          </strong>
        </div>
      </div>

      {testResult && (
        <div
          style={{
            marginTop: "14px",
            padding: "12px 14px",
            borderRadius: "8px",
            background: testResult.ok
              ? "rgba(16, 185, 129, 0.08)"
              : "rgba(239, 68, 68, 0.08)",
            border: `1px solid ${
              testResult.ok
                ? "rgba(16, 185, 129, 0.25)"
                : "rgba(239, 68, 68, 0.25)"
            }`,
          }}
        >
          {testResult.ok ? (
            <div style={{ fontSize: "0.85rem" }}>
              <strong
                style={{
                  color: "#10b981",
                  display: "block",
                  marginBottom: "4px",
                }}
              >
                ✓ Epic Games connection verified
              </strong>
              <span>
                Epic account: <code>{testResult.accountId}</code> · Live Friends:{" "}
                <strong>{testResult.friendsCount ?? 0}</strong> · Incoming
                Pending Requests:{" "}
                <strong>{testResult.incomingCount ?? 0}</strong>
              </span>
            </div>
          ) : (
            <div style={{ fontSize: "0.85rem", color: "#ef4444" }}>
              <strong>Connection Error:</strong> {testResult.error}
            </div>
          )}
        </div>
      )}
    </article>
  );
}

export function AddEpicAccountModal({
  onAccountAdded,
}: {
  onAccountAdded?: (account: SellerAccount) => void;
} = {}) {
  const [open, setOpen] = useState(false);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState("");
  const router = useRouter();

  // Primary 1-Paste Code state
  const [code, setCode] = useState("");

  // Advanced / Manual states
  const [showAdvanced, setShowAdvanced] = useState(false);
  const [advancedMode, setAdvancedMode] = useState<"credentials" | "manual">(
    "credentials",
  );
  const [accountId, setAccountId] = useState("");
  const [deviceId, setDeviceId] = useState("");
  const [secret, setSecret] = useState("");
  const [displayName, setDisplayName] = useState("");

  async function handleSubmit(e: React.FormEvent) {
    e.preventDefault();
    setBusy(true);
    setError("");

    try {
      let payload: unknown;

      if (!showAdvanced) {
        if (!code.trim()) {
          throw new Error(
            "Please paste your 32-character authorization code or redirect URL.",
          );
        }
        payload = {
          mode: "code",
          code: code.trim(),
        };
      } else if (advancedMode === "credentials") {
        if (!accountId.trim() || !deviceId.trim() || !secret.trim()) {
          throw new Error(
            "Account ID, Device ID, and Secret are all required.",
          );
        }
        payload = {
          mode: "credentials",
          accountId: accountId.trim(),
          deviceId: deviceId.trim(),
          secret: secret.trim(),
          displayName: displayName.trim() || undefined,
        };
      } else {
        if (!displayName.trim()) {
          throw new Error("Epic display name is required.");
        }
        payload = {
          mode: "manual",
          displayName: displayName.trim(),
        };
      }

      const res = await fetch("/api/admin/epic-bot/login", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify(payload),
      });

      const data = await res.json();
      if (!res.ok || !data.ok) {
        throw new Error(data.error || "Failed to add Epic account");
      }

      toast.success(
        data.message || "Epic account successfully connected and activated!",
      );

      if (onAccountAdded && data.account) {
        onAccountAdded(data.account);
      }

      setOpen(false);
      setCode("");
      setAccountId("");
      setDeviceId("");
      setSecret("");
      setDisplayName("");
      setShowAdvanced(false);
      router.refresh();
    } catch (err) {
      const msg = err instanceof Error ? err.message : "Failed to connect";
      setError(msg);
      toast.error(msg);
    } finally {
      setBusy(false);
    }
  }

  const epicLoginUrl =
    "https://www.epicgames.com/id/api/redirect?clientId=3f69e56c7649492c8cc29f1af08a8a12&responseType=code";

  return (
    <Dialog open={open} onOpenChange={setOpen}>
      <DialogTrigger asChild>
        <Button variant="default" size="sm">
          <Plus size={15} />
          Add Epic Account
        </Button>
      </DialogTrigger>
      <DialogContent className="max-w-xl">
        <DialogTitle className="dialog-title">
          Connect Epic Games Account
        </DialogTitle>
        <DialogDescription className="help-text">
          Authenticate a Fortnite Epic account for gifting. Each Epic account operates independently with permanent authentication.
        </DialogDescription>

        {error && (
          <div
            style={{
              padding: "10px 14px",
              borderRadius: "8px",
              background: "rgba(239, 68, 68, 0.12)",
              border: "1px solid rgba(239, 68, 68, 0.3)",
              color: "#f87171",
              fontSize: "0.85rem",
              marginTop: "8px",
              marginBottom: "8px",
            }}
          >
            {error}
          </div>
        )}

        <form
          onSubmit={handleSubmit}
          className="form-stack"
          style={{ gap: "16px", marginTop: "10px" }}
        >
          {!showAdvanced ? (
            <>
              {/* Step 1: Open Epic Games Login */}
              <div
                style={{
                  padding: "16px",
                  borderRadius: "10px",
                  background: "rgba(255, 255, 255, 0.03)",
                  border: "1px solid rgba(255, 255, 255, 0.08)",
                  display: "flex",
                  flexDirection: "column",
                  gap: "10px",
                }}
              >
                <div
                  style={{
                    display: "flex",
                    alignItems: "center",
                    gap: "8px",
                    color: "var(--text)",
                    fontWeight: 600,
                    fontSize: "0.9rem",
                  }}
                >
                  <span
                    style={{
                      width: "22px",
                      height: "22px",
                      borderRadius: "50%",
                      background: "rgba(198, 243, 107, 0.2)",
                      color: "var(--accent)",
                      display: "inline-flex",
                      alignItems: "center",
                      justifyContent: "center",
                      fontSize: "0.75rem",
                      fontWeight: 700,
                    }}
                  >
                    1
                  </span>
                  <span>Open Epic Games Login Page</span>
                </div>

                <div
                  style={{
                    fontSize: "0.82rem",
                    color: "var(--muted)",
                    lineHeight: 1.5,
                  }}
                >
                  Click below to open Epic Games in a new tab. Log into the Epic account
                  account you want to link:
                </div>

                <a
                  href={epicLoginUrl}
                  target="_blank"
                  rel="noopener noreferrer"
                  style={{
                    display: "inline-flex",
                    alignItems: "center",
                    gap: "8px",
                    background: "rgba(198, 243, 107, 0.15)",
                    border: "1px solid rgba(198, 243, 107, 0.4)",
                    color: "var(--accent)",
                    padding: "9px 16px",
                    borderRadius: "8px",
                    fontSize: "0.85rem",
                    fontWeight: 600,
                    textDecoration: "none",
                    width: "fit-content",
                    transition: "all 0.15s ease",
                  }}
                >
                  <ExternalLink size={15} />
                  Open Epic Games Login Page ↗
                </a>

                <div style={{ fontSize: "0.75rem", color: "#70777f" }}>
                  After signing in, Epic will redirect to a page showing your
                  32-character code (or JSON).
                </div>
              </div>

              {/* Step 2: Paste Code */}
              <div
                style={{
                  padding: "16px",
                  borderRadius: "10px",
                  background: "rgba(255, 255, 255, 0.03)",
                  border: "1px solid rgba(255, 255, 255, 0.08)",
                  display: "flex",
                  flexDirection: "column",
                  gap: "10px",
                }}
              >
                <div
                  style={{
                    display: "flex",
                    alignItems: "center",
                    gap: "8px",
                    color: "var(--text)",
                    fontWeight: 600,
                    fontSize: "0.9rem",
                  }}
                >
                  <span
                    style={{
                      width: "22px",
                      height: "22px",
                      borderRadius: "50%",
                      background: "rgba(16, 185, 129, 0.2)",
                      color: "#34d399",
                      display: "inline-flex",
                      alignItems: "center",
                      justifyContent: "center",
                      fontSize: "0.75rem",
                      fontWeight: 700,
                    }}
                  >
                    2
                  </span>
                  <span>Paste Authorization Code or Redirect URL</span>
                </div>

                <input
                  type="text"
                  placeholder="Paste 32-character code or full URL (e.g. eba5ce60258a425b8ad553c773e4ac22)..."
                  value={code}
                  onChange={(e) => {
                    setCode(e.target.value);
                    if (error) setError("");
                  }}
                  required
                  autoFocus
                  style={{
                    width: "100%",
                    fontFamily: "monospace",
                    padding: "10px 14px",
                    borderRadius: "8px",
                    fontSize: "0.85rem",
                    background: "rgba(0, 0, 0, 0.3)",
                    border: "1px solid rgba(255, 255, 255, 0.12)",
                    color: "var(--text)",
                  }}
                />

                <div style={{ fontSize: "0.75rem", color: "#70777f" }}>
                  💡 You can paste the 32-character code, the browser URL bar,
                  or the entire page JSON. The system will automatically extract
                  it and generate permanent device credentials.
                </div>
              </div>

              {/* Multi-Account Safety Guarantee */}
              <div
                style={{
                  padding: "10px 14px",
                  borderRadius: "8px",
                  background: "rgba(16, 185, 129, 0.06)",
                  border: "1px solid rgba(16, 185, 129, 0.2)",
                  color: "#34d399",
                  fontSize: "0.8rem",
                  display: "flex",
                  alignItems: "center",
                  gap: "8px",
                }}
              >
                <CheckCircle size={16} style={{ flexShrink: 0 }} />
                <span>
                  <strong>Multi-Account Safe:</strong> Connects as a new
                  independent Epic account. Existing accounts (like AbyQuest) remain
                  active and unaffected.
                </span>
              </div>
            </>
          ) : (
            <>
              {/* Advanced Mode Controls */}
              <div
                style={{ display: "flex", gap: "6px", marginBottom: "8px" }}
              >
                <button
                  type="button"
                  onClick={() => setAdvancedMode("credentials")}
                  style={{
                    padding: "6px 12px",
                    borderRadius: "6px",
                    fontSize: "0.82rem",
                    background:
                      advancedMode === "credentials"
                        ? "rgba(16, 185, 129, 0.2)"
                        : "transparent",
                    color:
                      advancedMode === "credentials" ? "#34d399" : "var(--muted)",
                    border: `1px solid ${
                      advancedMode === "credentials"
                        ? "rgba(16, 185, 129, 0.4)"
                        : "rgba(255, 255, 255, 0.08)"
                    }`,
                    cursor: "pointer",
                  }}
                >
                  Direct Device Keys
                </button>
                <button
                  type="button"
                  onClick={() => setAdvancedMode("manual")}
                  style={{
                    padding: "6px 12px",
                    borderRadius: "6px",
                    fontSize: "0.82rem",
                    background:
                      advancedMode === "manual"
                        ? "rgba(255, 255, 255, 0.1)"
                        : "transparent",
                    color: advancedMode === "manual" ? "var(--text)" : "var(--muted)",
                    border: `1px solid ${
                      advancedMode === "manual"
                        ? "rgba(255, 255, 255, 0.3)"
                        : "rgba(255, 255, 255, 0.08)"
                    }`,
                    cursor: "pointer",
                  }}
                >
                  Manual Tracking Only
                </button>
              </div>

              {advancedMode === "credentials" ? (
                <>
                  <div>
                    <label
                      style={{
                        display: "block",
                        fontSize: "0.82rem",
                        marginBottom: "4px",
                      }}
                    >
                      Account ID *
                    </label>
                    <input
                      type="text"
                      placeholder="e.g. 4735ec042f34423198531e22d5f15e4a"
                      value={accountId}
                      onChange={(e) => setAccountId(e.target.value)}
                      required
                      style={{
                        width: "100%",
                        padding: "8px 12px",
                        borderRadius: "6px",
                        background: "rgba(0,0,0,0.3)",
                        border: "1px solid rgba(255,255,255,0.12)",
                        color: "var(--text)",
                      }}
                    />
                  </div>
                  <div>
                    <label
                      style={{
                        display: "block",
                        fontSize: "0.82rem",
                        marginBottom: "4px",
                      }}
                    >
                      Device ID *
                    </label>
                    <input
                      type="text"
                      placeholder="Permanent Device ID"
                      value={deviceId}
                      onChange={(e) => setDeviceId(e.target.value)}
                      required
                      style={{
                        width: "100%",
                        padding: "8px 12px",
                        borderRadius: "6px",
                        background: "rgba(0,0,0,0.3)",
                        border: "1px solid rgba(255,255,255,0.12)",
                        color: "var(--text)",
                      }}
                    />
                  </div>
                  <div>
                    <label
                      style={{
                        display: "block",
                        fontSize: "0.82rem",
                        marginBottom: "4px",
                      }}
                    >
                      Secret *
                    </label>
                    <input
                      type="password"
                      placeholder="Device Auth Secret"
                      value={secret}
                      onChange={(e) => setSecret(e.target.value)}
                      required
                      style={{
                        width: "100%",
                        padding: "8px 12px",
                        borderRadius: "6px",
                        background: "rgba(0,0,0,0.3)",
                        border: "1px solid rgba(255,255,255,0.12)",
                        color: "var(--text)",
                      }}
                    />
                  </div>
                  <div>
                    <label
                      style={{
                        display: "block",
                        fontSize: "0.82rem",
                        marginBottom: "4px",
                      }}
                    >
                      Epic Display Name (optional)
                    </label>
                    <input
                      type="text"
                      placeholder="Auto-resolved if blank"
                      value={displayName}
                      onChange={(e) => setDisplayName(e.target.value)}
                      style={{
                        width: "100%",
                        padding: "8px 12px",
                        borderRadius: "6px",
                        background: "rgba(0,0,0,0.3)",
                        border: "1px solid rgba(255,255,255,0.12)",
                        color: "var(--text)",
                      }}
                    />
                  </div>
                </>
              ) : (
                <div>
                  <label
                    style={{
                      display: "block",
                      fontSize: "0.82rem",
                      marginBottom: "4px",
                    }}
                  >
                    Epic Display Name *
                  </label>
                  <input
                    type="text"
                    placeholder="Exact in-game Epic username"
                    value={displayName}
                    onChange={(e) => setDisplayName(e.target.value)}
                    required
                    style={{
                      width: "100%",
                      padding: "8px 12px",
                      borderRadius: "6px",
                      background: "rgba(0,0,0,0.3)",
                      border: "1px solid rgba(255,255,255,0.12)",
                      color: "var(--text)",
                    }}
                  />
                </div>
              )}
            </>
          )}

          {/* Toggle between 1-Paste & Advanced */}
          <div style={{ textAlign: "right" }}>
            <button
              type="button"
              onClick={() => {
                setShowAdvanced(!showAdvanced);
                setError("");
              }}
              style={{
                background: "transparent",
                border: "none",
                color: "#70777f",
                fontSize: "0.78rem",
                cursor: "pointer",
                textDecoration: "underline",
              }}
            >
              {showAdvanced
                ? "← Back to 1-Step Code Login"
                : "Advanced: Direct Device Keys"}
            </button>
          </div>

          {/* Dialog Action Buttons */}
          <div
            className="button-row"
            style={{
              marginTop: "8px",
              display: "flex",
              justifyContent: "flex-end",
              gap: "8px",
            }}
          >
            <Button
              type="button"
              variant="outline"
              onClick={() => setOpen(false)}
            >
              Cancel
            </Button>
            <Button
              type="submit"
              loading={busy} disabled={busy || (!showAdvanced && !code.trim())}
              style={{
                background: "#10b981",
                color: "#fff",
                fontWeight: 600,
              }}
            >
              {busy ? (
                <>
                  <RefreshCw
                    size={14}
                    className="animate-spin"
                    style={{ marginRight: 6 }}
                  />
                  Activating & Syncing...
                </>
              ) : (
                <>
                  <Plus size={14} style={{ marginRight: 6 }} />
                  Connect & Activate Account
                </>
              )}
            </Button>
          </div>
        </form>
      </DialogContent>
    </Dialog>
  );
}

export function AccountQuotaTracker({ quota }: { quota: AccountGiftingQuota }) {
  const isFull = quota.isFull;
  const isWarning = quota.remainingSlots === 1;

  return (
    <div className="account-quota-section" style={{ marginTop: "12px" }}>
      <div
        className="source-row"
        style={{
          alignItems: "center",
          marginBottom: "8px",
        }}
      >
        <div style={{ display: "flex", alignItems: "center", gap: "6px" }}>
          <span style={{ fontSize: "0.85rem", fontWeight: 600 }}>
            Daily Gifting Quota
          </span>
          <span style={{ fontSize: "0.75rem", color: "#a5aab0" }}>
            (5/5 limit)
          </span>
        </div>
        <span
          className={`status-badge ${
            isFull
              ? "status-failed"
              : isWarning
                ? "status-pending"
                : "status-verified"
          }`}
          style={{ fontSize: "0.75rem", padding: "3px 8px" }}
        >
          {quota.remainingSlots} / {quota.maxSlots} Slots Available
        </span>
      </div>

      {/* Visual Slot Pills */}
      <div
        style={{
          display: "grid",
          gridTemplateColumns: "repeat(5, 1fr)",
          gap: "6px",
          marginBottom: "10px",
        }}
      >
        {quota.slots.map((slot) => (
          <div
            key={slot.slotNumber}
            style={{
              padding: "6px 4px",
              borderRadius: "6px",
              textAlign: "center",
              fontSize: "0.7rem",
              fontWeight: 600,
              background: slot.isAvailable
                ? "rgba(16, 185, 129, 0.12)"
                : "rgba(245, 158, 11, 0.14)",
              border: `1px solid ${
                slot.isAvailable
                  ? "rgba(16, 185, 129, 0.3)"
                  : "rgba(245, 158, 11, 0.35)"
              }`,
              color: slot.isAvailable ? "#10b981" : "#f59e0b",
            }}
          >
            <div>Slot {slot.slotNumber}</div>
            <div style={{ fontSize: "0.65rem", marginTop: "2px" }}>
              {slot.isAvailable ? "Free" : "In Use"}
            </div>
          </div>
        ))}
      </div>

      {/* Expandable Return Timetable in Ethiopian Local Time (UTC+3) */}
      <details
        style={{
          background: "rgba(255, 255, 255, 0.02)",
          border: "1px solid rgba(255, 255, 255, 0.08)",
          borderRadius: "8px",
          padding: "8px 12px",
          marginTop: "6px",
        }}
      >
        <summary
          style={{
            cursor: "pointer",
            fontSize: "0.8rem",
            color: "var(--accent)",
            fontWeight: 500,
          }}
        >
          View slot return schedule (Ethiopian Time UTC+3)
        </summary>
        <div style={{ marginTop: "10px", display: "grid", gap: "8px" }}>
          {quota.slots.map((slot) => (
            <div
              key={slot.slotNumber}
              style={{
                display: "flex",
                justifyContent: "space-between",
                alignItems: "center",
                padding: "6px 8px",
                borderRadius: "6px",
                background: "rgba(255, 255, 255, 0.03)",
                fontSize: "0.78rem",
              }}
            >
              <div>
                <strong style={{ marginRight: "6px" }}>
                  Slot {slot.slotNumber}:
                </strong>
                {slot.isAvailable ? (
                  <span style={{ color: "#10b981" }}>Available now</span>
                ) : (
                  <span style={{ color: "#f59e0b" }}>
                    Returns {slot.resetsAtFormatted}
                  </span>
                )}
              </div>
              {slot.orderNumber && slot.orderId && (
                <Link
                  prefetch={false}
                  href={`/admin/orders/${slot.orderId}`}
                  style={{
                    color: "var(--accent)",
                    textDecoration: "underline",
                    fontSize: "0.75rem",
                  }}
                >
                  {slot.orderNumber}
                </Link>
              )}
            </div>
          ))}
          <p
            style={{
              fontSize: "0.72rem",
              color: "#a5aab0",
              margin: "4px 0 0",
              lineHeight: 1.4,
            }}
          >
            Fortnite strictly permits 5 gifts per 24 hours per Epic account.
            Each slot re-opens exactly 24 hours after an order is gifted.
          </p>
        </div>
      </details>
    </div>
  );
}
