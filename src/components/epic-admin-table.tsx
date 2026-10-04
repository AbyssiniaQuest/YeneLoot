"use client";

import { useState, useEffect } from "react";
import Link from "next/link";
import { useRouter } from "next/navigation";
import * as DialogPrimitive from "@radix-ui/react-dialog";
import { toast } from "sonner";
import {
  RefreshCw,
  UserCheck,
  Pause,
  Play,
  Trash2,
  X,
  Clock,
  Coins,
  ArrowRight,
  Eye,
  EyeOff,
  Gift,
} from "lucide-react";
import type { State, SellerAccount, Order } from "@/lib/types";
import {
  getAccountGiftingSlots,
  type AccountGiftingQuota,
} from "@/lib/epic-workflow";
import { AddEpicAccountModal } from "./epic-admin-bot";

// Helper: Format Ethiopian Time (UTC+3)
function formatEatTime(
  dateInput: string | Date | number,
  timezone = "Africa/Addis_Ababa",
): string {
  const d =
    typeof dateInput === "string" || typeof dateInput === "number"
      ? new Date(dateInput)
      : dateInput;
  return new Intl.DateTimeFormat("en-GB", {
    timeZone: timezone,
    hour: "2-digit",
    minute: "2-digit",
    hour12: false,
  }).format(d);
}

function formatEatDateTime(
  dateInput: string | Date | number,
  timezone = "Africa/Addis_Ababa",
): string {
  const d =
    typeof dateInput === "string" || typeof dateInput === "number"
      ? new Date(dateInput)
      : dateInput;
  return new Intl.DateTimeFormat("en-US", {
    timeZone: timezone,
    month: "short",
    day: "numeric",
    hour: "numeric",
    minute: "2-digit",
    hour12: true,
  }).format(d);
}

function formatRelativeTime(dateStr: string | null | undefined): string {
  if (!dateStr) return "Never";
  const diffMs = Date.now() - Date.parse(dateStr);
  if (!Number.isFinite(diffMs) || diffMs < 0) return "Just now";
  const mins = Math.floor(diffMs / 60000);
  if (mins < 1) return "Just now";
  if (mins < 60) return `${mins}m ago`;
  const hours = Math.floor(mins / 60);
  if (hours < 24) return `${hours}h ago`;
  const days = Math.floor(hours / 24);
  return `${days}d ago`;
}

function formatResetTimeDisplay(
  resetsAtMs: number | undefined,
  fallbackFormatted?: string,
  timezone = "Africa/Addis_Ababa",
): string {
  if (fallbackFormatted) return fallbackFormatted;
  if (!resetsAtMs) return "Within 24h";
  const nowMs = Date.now();
  if (resetsAtMs <= nowMs) return "Ready now";

  const nowDate = new Date(nowMs);
  const resetDate = new Date(resetsAtMs);

  const nowDay = new Intl.DateTimeFormat("en-CA", {
    timeZone: timezone,
    year: "numeric",
    month: "2-digit",
    day: "2-digit",
  }).format(nowDate);

  const resetDay = new Intl.DateTimeFormat("en-CA", {
    timeZone: timezone,
    year: "numeric",
    month: "2-digit",
    day: "2-digit",
  }).format(resetDate);

  const tomorrowDate = new Date(nowMs + 86400000);
  const tomorrowDay = new Intl.DateTimeFormat("en-CA", {
    timeZone: timezone,
    year: "numeric",
    month: "2-digit",
    day: "2-digit",
  }).format(tomorrowDate);

  const timeStr = new Intl.DateTimeFormat("en-US", {
    timeZone: timezone,
    hour: "numeric",
    minute: "2-digit",
    hour12: true,
  }).format(resetDate);

  if (resetDay === nowDay) return `Today at ${timeStr}`;
  if (resetDay === tomorrowDay) return `Tomorrow at ${timeStr}`;
  const monthDay = new Intl.DateTimeFormat("en-US", {
    timeZone: timezone,
    month: "short",
    day: "numeric",
  }).format(resetDate);
  return `${monthDay} at ${timeStr}`;
}

interface AccountDetailDrawerProps {
  account: SellerAccount | null;
  state: State;
  open: boolean;
  onOpenChange: (open: boolean) => void;
  onAccountSynced?: (data: {
    accountId: string;
    vbucks: number;
    availableSlots: number;
    usedSlots: number;
    nextRecoveryText: string | null;
    friendsCount: number;
    syncedAt: string;
    activeGifts?: Array<{
      giftedAtMs: number;
      resetsAtMs: number;
      resetsAtFormatted: string;
      toAccountId?: string;
    }> | null;
  }) => void;
  onVbucksSynced: (
    accountId: string,
    vbucks: number,
    syncedAt: string,
    breakdown?: Record<string, number>,
  ) => void;
  onStatusToggled: (accountId: string, newStatus: "ACTIVE" | "PAUSED") => void;
  onVisibilityToggled?: (accountId: string, isHidden: boolean) => void;
  onAccountRemoved?: (accountId: string) => void;
  /** Hiding, removing and adding bots need the `bots` permission (super admins). */
  canManageBots?: boolean;
}

export function AccountDetailDrawer({
  account,
  state,
  open,
  onOpenChange,
  onAccountSynced,
  onVbucksSynced,
  onStatusToggled,
  onVisibilityToggled,
  onAccountRemoved,
  canManageBots = true,
}: AccountDetailDrawerProps) {
  const router = useRouter();
  const [syncingAll, setSyncingAll] = useState(false);
  const [syncingFriends, setSyncingFriends] = useState(false);
  const [togglingStatus, setTogglingStatus] = useState(false);
  const [togglingVisibility, setTogglingVisibility] = useState(false);
  const [removing, setRemoving] = useState(false);
  const [confirmRemove, setConfirmRemove] = useState(false);
  const [nowMs] = useState(() => Date.now());

  if (!account) return null;

  const timezone = state.settings.timezone || "Africa/Addis_Ababa";
  const pendingGifts = account.activeGifts || [];
  const effectiveAvailableGifts =
    account.availableSlots !== null && account.availableSlots !== undefined
      ? account.availableSlots
      : Math.max(0, 5 - pendingGifts.length);
  const effectiveNextRecoveryText =
    account.nextRecoveryText ||
    (pendingGifts.length > 0
      ? `Next gift unlocks ${pendingGifts[0].resetsAtFormatted}`
      : "All 5 gifts ready now");

  async function handleSyncAll() {
    if (!account) return;
    setSyncingAll(true);
    try {
      const res = await fetch("/api/admin/epic-bot/sync", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ sellerAccountId: account.id }),
      });
      const data = await res.json();
      if (!res.ok || !data.ok) {
        throw new Error(data.error || "Failed to sync account");
      }
      if (onAccountSynced) {
        onAccountSynced({
          accountId: account.id,
          vbucks: data.vbucks,
          availableSlots: data.availableSlots,
          usedSlots: data.usedSlots,
          nextRecoveryText: data.nextRecoveryText,
          friendsCount: data.friendsCount,
          syncedAt: data.syncedAt,
          activeGifts: data.activeGifts,
        });
      }
      onVbucksSynced(account.id, data.vbucks, data.syncedAt);
      toast.success(
        data.message ||
          `${data.displayName || account.displayName} metrics synced successfully!`,
      );
      router.refresh();
    } catch (err) {
      const msg = err instanceof Error ? err.message : "Sync failed";
      toast.error(msg);
    } finally {
      setSyncingAll(false);
    }
  }

  async function handleSyncFriends() {
    if (!account) return;
    setSyncingFriends(true);
    try {
      const res = await fetch("/api/admin/epic-bot/friends/sync", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ sellerAccountId: account.id }),
      });
      const data = await res.json();
      if (!res.ok || !data.ok) {
        throw new Error(data.error || "Failed to sync friends");
      }
      if (onAccountSynced) {
        onAccountSynced({
          accountId: account.id,
          vbucks: account.vbucksBalance ?? 0,
          availableSlots: account.availableSlots ?? 5,
          usedSlots: account.usedSlots ?? 0,
          nextRecoveryText: account.nextRecoveryText ?? null,
          friendsCount: data.friendsCount,
          syncedAt: data.syncedAt,
        });
      }
      toast.success(
        data.message ||
          `Friend list synced! Total friends: ${data.friendsCount}`,
      );
      router.refresh();
    } catch (err) {
      const msg = err instanceof Error ? err.message : "Friend sync failed";
      toast.error(msg);
    } finally {
      setSyncingFriends(false);
    }
  }

  async function handleToggleStatus() {
    if (!account) return;
    const nextStatus = account.status === "ACTIVE" ? "PAUSED" : "ACTIVE";
    setTogglingStatus(true);
    try {
      const res = await fetch("/api/admin/epic-bot/toggle-status", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({
          sellerAccountId: account.id,
          status: nextStatus,
        }),
      });
      const data = await res.json();
      if (!res.ok || !data.ok) {
        throw new Error(data.error || "Failed to toggle status");
      }
      onStatusToggled(account.id, nextStatus);
      toast.success(
        nextStatus === "ACTIVE"
          ? "Account resumed! Accepting new orders."
          : "Account paused. New orders temporarily halted.",
      );
      router.refresh();
    } catch (err) {
      const msg = err instanceof Error ? err.message : "Status update failed";
      toast.error(msg);
    } finally {
      setTogglingStatus(false);
    }
  }

  async function handleToggleVisibility() {
    if (!account) return;
    const nextHidden = !account.isHidden;
    setTogglingVisibility(true);
    try {
      const res = await fetch("/api/admin/epic-bot/toggle-visibility", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({
          sellerAccountId: account.id,
          isHidden: nextHidden,
        }),
      });
      const data = await res.json();
      if (!res.ok || !data.ok) {
        throw new Error(data.error || "Failed to toggle visibility");
      }
      if (onVisibilityToggled) {
        onVisibilityToggled(account.id, nextHidden);
      }
      toast.success(
        data.message ||
          (nextHidden
            ? "Account is now hidden from customers."
            : "Account is now visible to customers."),
      );
      router.refresh();
    } catch (err) {
      const msg =
        err instanceof Error ? err.message : "Visibility update failed";
      toast.error(msg);
    } finally {
      setTogglingVisibility(false);
    }
  }

  async function handleRemoveAccount() {
    if (!account) return;
    setRemoving(true);
    try {
      const res = await fetch("/api/admin/epic-bot/delete", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ sellerAccountId: account.id }),
      });
      const data = await res.json();
      if (!res.ok || !data.ok) {
        throw new Error(data.error || "Failed to remove account");
      }
      if (onAccountRemoved) {
        onAccountRemoved(account.id);
      }
      toast.success(
        data.message || "Epic account removed. Order history was kept.",
      );
      onOpenChange(false);
      setConfirmRemove(false);
      router.refresh();
    } catch (err) {
      const msg = err instanceof Error ? err.message : "Removal failed";
      toast.error(msg);
    } finally {
      setRemoving(false);
    }
  }

  return (
    <DialogPrimitive.Root open={open} onOpenChange={onOpenChange}>
      <DialogPrimitive.Portal>
        <DialogPrimitive.Overlay className="drawer-overlay" />
        <DialogPrimitive.Content className="drawer-content">
          {/* Header */}
          <div className="drawer-header">
            <div>
              <div
                style={{
                  display: "flex",
                  alignItems: "center",
                  gap: "8px",
                  flexWrap: "wrap",
                }}
              >
                <DialogPrimitive.Title
                  style={{
                    fontSize: "1.25rem",
                    fontWeight: 700,
                    margin: 0,
                    color: "var(--text)",
                  }}
                >
                  {account.displayName}
                </DialogPrimitive.Title>
                {account.isPrimary && (
                  <span
                    style={{
                      background: "rgba(198, 243, 107, 0.2)",
                      border: "1px solid rgba(198, 243, 107, 0.4)",
                      color: "var(--accent)",
                      padding: "2px 8px",
                      borderRadius: "6px",
                      fontSize: "0.7rem",
                      fontWeight: 700,
                      letterSpacing: "0.05em",
                    }}
                  >
                    PRIMARY
                  </span>
                )}
                <span
                  className={`status-badge ${
                    account.status === "ACTIVE"
                      ? "status-verified"
                      : account.status === "PAUSED"
                        ? "status-pending"
                        : "status-failed"
                  }`}
                  style={{ fontSize: "0.72rem", padding: "2px 8px" }}
                >
                  {account.status}
                </span>
              </div>
              <DialogPrimitive.Description
                style={{
                  fontSize: "0.85rem",
                  color: "var(--muted)",
                  margin: "4px 0 0",
                }}
              >
                Region: {account.region || "GLOBAL"}
                {account.friendsCount !== null &&
                account.friendsCount !== undefined
                  ? ` · ${account.friendsCount} Friends`
                  : ""}
                {account.epicAccountId ? ` · ID: ${account.epicAccountId}` : ""}
              </DialogPrimitive.Description>
            </div>
            <DialogPrimitive.Close
              style={{
                background: "transparent",
                border: "none",
                color: "var(--muted)",
                cursor: "pointer",
                padding: "4px",
                borderRadius: "6px",
                display: "inline-flex",
                alignItems: "center",
                justifyContent: "center",
              }}
              aria-label="Close drawer"
            >
              <X size={20} />
            </DialogPrimitive.Close>
          </div>

          {/* Body */}
          <div className="drawer-body">
            {/* V-Bucks Balance Card */}
            <div
              style={{
                background:
                  "linear-gradient(135deg, rgba(16, 185, 129, 0.12) 0%, rgba(5, 150, 105, 0.04) 100%)",
                border: "1px solid rgba(16, 185, 129, 0.3)",
                borderRadius: "12px",
                padding: "18px 20px",
                display: "flex",
                flexDirection: "column",
                gap: "12px",
              }}
            >
              <div
                style={{
                  display: "flex",
                  alignItems: "center",
                  justifyContent: "space-between",
                }}
              >
                <div
                  style={{
                    display: "flex",
                    alignItems: "center",
                    gap: "8px",
                    color: "#a7f3d0",
                    fontSize: "0.82rem",
                    fontWeight: 600,
                    textTransform: "uppercase",
                    letterSpacing: "0.05em",
                  }}
                >
                  <Coins size={16} />
                  <span>Fortnite V-Bucks & Metrics</span>
                </div>
                <button
                  type="button"
                  disabled={syncingAll}
                  onClick={handleSyncAll}
                  style={{
                    display: "inline-flex",
                    alignItems: "center",
                    gap: "6px",
                    background: "rgba(16, 185, 129, 0.2)",
                    border: "1px solid rgba(16, 185, 129, 0.4)",
                    color: "#34d399",
                    padding: "5px 12px",
                    borderRadius: "6px",
                    fontSize: "0.8rem",
                    fontWeight: 600,
                    cursor: syncingAll ? "wait" : "pointer",
                    transition: "all 0.15s ease",
                  }}
                >
                  <RefreshCw
                    size={14}
                    className={syncingAll ? "animate-spin" : ""}
                  />
                  {syncingAll ? "Syncing..." : "Sync Authoritative Data"}
                </button>
              </div>

              <div>
                <div
                  style={{
                    fontSize: "2rem",
                    fontWeight: 800,
                    color: "var(--text)",
                    letterSpacing: "-0.02em",
                  }}
                >
                  {account.vbucksBalance !== null &&
                  account.vbucksBalance !== undefined
                    ? `${account.vbucksBalance.toLocaleString()} V-Bucks`
                    : "— Not Synced"}
                </div>
                <div
                  style={{
                    fontSize: "0.78rem",
                    color: "var(--muted)",
                    marginTop: "4px",
                  }}
                >
                  {account.vbucksSyncedAt ? (
                    <>
                      Last updated from Epic:{" "}
                      <strong>
                        {formatEatDateTime(account.vbucksSyncedAt, timezone)}
                      </strong>{" "}
                      ({formatRelativeTime(account.vbucksSyncedAt)})
                    </>
                  ) : (
                    "Click 'Sync Authoritative Data' to query authoritative balance from Fortnite MCP."
                  )}
                </div>
              </div>
            </div>

            {/* Live Fortnite Gift Allowance: 5 Real Slots */}
            <div
              style={{
                background: "rgba(255, 255, 255, 0.02)",
                border: "1px solid rgba(255, 255, 255, 0.08)",
                borderRadius: "12px",
                padding: "18px 20px",
                display: "flex",
                flexDirection: "column",
                gap: "14px",
              }}
            >
              {/* Header Row */}
              <div
                style={{
                  display: "flex",
                  alignItems: "center",
                  justifyContent: "space-between",
                }}
              >
                <div
                  style={{
                    display: "flex",
                    alignItems: "center",
                    gap: "8px",
                    color: "#e8e9ea",
                    fontSize: "0.88rem",
                    fontWeight: 600,
                  }}
                >
                  <Gift size={16} style={{ color: "#34d399" }} />
                  <span>Fortnite 24h Rolling Quota</span>
                </div>
                <span
                  style={{
                    padding: "4px 10px",
                    borderRadius: "6px",
                    fontSize: "0.82rem",
                    fontWeight: 700,
                    background: !account.giftingSyncedAt
                      ? "rgba(255, 255, 255, 0.06)"
                      : effectiveAvailableGifts === 5
                        ? "rgba(16, 185, 129, 0.15)"
                        : effectiveAvailableGifts === 0
                          ? "rgba(239, 68, 68, 0.15)"
                          : "rgba(245, 158, 11, 0.15)",
                    border: `1px solid ${
                      !account.giftingSyncedAt
                        ? "rgba(255, 255, 255, 0.12)"
                        : effectiveAvailableGifts === 5
                          ? "rgba(16, 185, 129, 0.35)"
                          : effectiveAvailableGifts === 0
                            ? "rgba(239, 68, 68, 0.35)"
                            : "rgba(245, 158, 11, 0.35)"
                    }`,
                    color: !account.giftingSyncedAt
                      ? "var(--muted)"
                      : effectiveAvailableGifts === 5
                        ? "#34d399"
                        : effectiveAvailableGifts === 0
                          ? "#f87171"
                          : "#fbbf24",
                  }}
                >
                  {account.giftingSyncedAt
                    ? `${effectiveAvailableGifts} / 5 Slots Left`
                    : "— Unsynced"}
                </span>
              </div>

              {/* Clean 5-Segment Visual Progress Bar */}
              <div
                style={{
                  display: "flex",
                  gap: "6px",
                  width: "100%",
                  height: "8px",
                }}
              >
                {[1, 2, 3, 4, 5].map((idx) => {
                  const isAvailable =
                    Boolean(account.giftingSyncedAt) &&
                    idx <= effectiveAvailableGifts;
                  return (
                    <div
                      key={idx}
                      style={{
                        flex: 1,
                        height: "100%",
                        borderRadius: "4px",
                        background: !account.giftingSyncedAt
                          ? "rgba(255, 255, 255, 0.08)"
                          : isAvailable
                            ? "linear-gradient(90deg, #10b981, #34d399)"
                            : "rgba(245, 158, 11, 0.35)",
                        boxShadow:
                          account.giftingSyncedAt && isAvailable
                            ? "0 0 8px rgba(16, 185, 129, 0.3)"
                            : "none",
                        transition: "all 0.3s ease",
                      }}
                    />
                  );
                })}
              </div>

              {/* Subtitle / Next Unlock Time */}
              <div
                style={{
                  fontSize: "0.82rem",
                  color: "var(--muted)",
                  display: "flex",
                  alignItems: "center",
                  justifyContent: "space-between",
                  flexWrap: "wrap",
                  gap: "6px",
                }}
              >
                <span>
                  {!account.giftingSyncedAt ? (
                    <span style={{ color: "var(--muted)" }}>
                      Sync required to detect real 24h gift usage.
                    </span>
                  ) : effectiveAvailableGifts === 5 ? (
                    <span style={{ color: "#34d399", fontWeight: 600 }}>
                      ✓ All 5 daily gifts are ready to send now.
                    </span>
                  ) : (
                    <span>
                      ⏱️ <strong>{effectiveNextRecoveryText}</strong>
                    </span>
                  )}
                </span>
                {account.giftingSyncedAt && (
                  <span style={{ fontSize: "0.74rem", color: "#70777f" }}>
                    Live Fortnite sync:{" "}
                    {formatRelativeTime(account.giftingSyncedAt)}
                  </span>
                )}
              </div>

              {/* The 5 Real Slots: 100% dynamic, no fake 'Ready' */}
              {account.giftingSyncedAt ? (
                <div
                  style={{
                    display: "grid",
                    gap: "8px",
                    marginTop: "2px",
                  }}
                >
                  {Array.from({ length: 5 }, (_, i) => {
                    const slotNum = i + 1;
                    const isAvail = slotNum <= effectiveAvailableGifts;

                    if (isAvail) {
                      return (
                        <div
                          key={slotNum}
                          style={{
                            display: "flex",
                            alignItems: "center",
                            justifyContent: "space-between",
                            padding: "10px 14px",
                            borderRadius: "8px",
                            background: "rgba(16, 185, 129, 0.04)",
                            border: "1px solid rgba(16, 185, 129, 0.15)",
                            fontSize: "0.84rem",
                          }}
                        >
                          <div
                            style={{
                              display: "flex",
                              alignItems: "center",
                              gap: "10px",
                            }}
                          >
                            <span
                              style={{
                                width: "24px",
                                height: "24px",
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
                              {slotNum}
                            </span>
                            <div>
                              <div
                                style={{ fontWeight: 600, color: "#34d399" }}
                              >
                                Ready
                              </div>
                              <div
                                style={{
                                  fontSize: "0.72rem",
                                  color: "var(--muted)",
                                  marginTop: "1px",
                                }}
                              >
                                Available to send now
                              </div>
                            </div>
                          </div>

                          <div style={{ textAlign: "right" }}>
                            <span
                              style={{
                                fontSize: "0.78rem",
                                padding: "3px 8px",
                                borderRadius: "4px",
                                background: "rgba(16, 185, 129, 0.12)",
                                border: "1px solid rgba(16, 185, 129, 0.3)",
                                color: "#34d399",
                                fontWeight: 600,
                              }}
                            >
                              Ready
                            </span>
                          </div>
                        </div>
                      );
                    }

                    const cooldownIdx = slotNum - effectiveAvailableGifts - 1;
                    const gift = pendingGifts[cooldownIdx];
                    const unlockTimeText = gift
                      ? formatResetTimeDisplay(
                          gift.resetsAtMs,
                          gift.resetsAtFormatted,
                          timezone,
                        )
                      : "Within 24 hours";

                    return (
                      <div
                        key={slotNum}
                        style={{
                          display: "flex",
                          alignItems: "center",
                          justifyContent: "space-between",
                          padding: "10px 14px",
                          borderRadius: "8px",
                          background: "rgba(245, 158, 11, 0.04)",
                          border: "1px solid rgba(245, 158, 11, 0.15)",
                          fontSize: "0.84rem",
                        }}
                      >
                        <div
                          style={{
                            display: "flex",
                            alignItems: "center",
                            gap: "10px",
                          }}
                        >
                          <span
                            style={{
                              width: "24px",
                              height: "24px",
                              borderRadius: "50%",
                              background: "rgba(245, 158, 11, 0.2)",
                              color: "#fbbf24",
                              display: "inline-flex",
                              alignItems: "center",
                              justifyContent: "center",
                              fontSize: "0.75rem",
                              fontWeight: 700,
                            }}
                          >
                            {slotNum}
                          </span>
                          <div>
                            <div style={{ fontWeight: 600, color: "var(--text)" }}>
                              In 24h Cooldown
                            </div>
                            <div
                              style={{
                                fontSize: "0.72rem",
                                color: "var(--muted)",
                                marginTop: "1px",
                              }}
                            >
                              {gift?.toAccountId
                                ? `Sent to account: ${gift.toAccountId.slice(0, 10)}...`
                                : "Gift sent in the last 24 hours"}
                            </div>
                          </div>
                        </div>

                        <div style={{ textAlign: "right" }}>
                          <span
                            style={{
                              fontSize: "0.78rem",
                              padding: "3px 8px",
                              borderRadius: "4px",
                              background: "rgba(245, 158, 11, 0.12)",
                              border: "1px solid rgba(245, 158, 11, 0.3)",
                              color: "#fbbf24",
                              fontWeight: 600,
                            }}
                          >
                            Unlocks {unlockTimeText}
                          </span>
                        </div>
                      </div>
                    );
                  })}
                </div>
              ) : (
                <div
                  style={{
                    padding: "24px 16px",
                    borderRadius: "8px",
                    background: "rgba(255, 255, 255, 0.02)",
                    border: "1px dashed rgba(255, 255, 255, 0.12)",
                    textAlign: "center",
                    color: "var(--muted)",
                    fontSize: "0.85rem",
                  }}
                >
                  <Clock
                    size={22}
                    style={{ margin: "0 auto 8px", opacity: 0.5 }}
                  />
                  <div
                    style={{
                      fontWeight: 600,
                      color: "#d4d6d8",
                      marginBottom: "4px",
                    }}
                  >
                    Gifting Slots Not Yet Synced
                  </div>
                  <div style={{ fontSize: "0.78rem", color: "#70777f" }}>
                    Click &apos;Sync Authoritative Data&apos; above to query
                    live gifting quota and 24h active gifts from Fortnite.
                  </div>
                </div>
              )}
            </div>

            {/* Quick Actions & Controls */}
            <div
              style={{
                background: "rgba(255, 255, 255, 0.02)",
                border: "1px solid rgba(255, 255, 255, 0.08)",
                borderRadius: "12px",
                padding: "18px 20px",
                display: "grid",
                gap: "10px",
              }}
            >
              <div
                style={{
                  fontSize: "0.85rem",
                  fontWeight: 600,
                  color: "#e8e9ea",
                }}
              >
                Account Controls
              </div>

              <div style={{ display: "flex", gap: "8px", flexWrap: "wrap" }}>
                <button
                  type="button"
                  disabled={syncingFriends}
                  onClick={handleSyncFriends}
                  className="button"
                  style={{
                    display: "inline-flex",
                    alignItems: "center",
                    gap: "6px",
                    background: "rgba(198, 243, 107, 0.12)",
                    border: "1px solid rgba(198, 243, 107, 0.35)",
                    color: "var(--accent)",
                    padding: "8px 14px",
                    borderRadius: "6px",
                    fontSize: "0.82rem",
                    fontWeight: 600,
                    cursor: syncingFriends ? "wait" : "pointer",
                  }}
                >
                  <UserCheck
                    size={15}
                    className={syncingFriends ? "animate-spin" : ""}
                  />
                  {syncingFriends ? "Syncing..." : "Sync Friend List"}
                </button>

                <button
                  type="button"
                  disabled={togglingStatus}
                  onClick={handleToggleStatus}
                  className="button"
                  style={{
                    display: "inline-flex",
                    alignItems: "center",
                    gap: "6px",
                    background:
                      account.status === "ACTIVE"
                        ? "rgba(245, 158, 11, 0.12)"
                        : "rgba(16, 185, 129, 0.12)",
                    border: `1px solid ${
                      account.status === "ACTIVE"
                        ? "rgba(245, 158, 11, 0.35)"
                        : "rgba(16, 185, 129, 0.35)"
                    }`,
                    color: account.status === "ACTIVE" ? "#fbbf24" : "#34d399",
                    padding: "8px 14px",
                    borderRadius: "6px",
                    fontSize: "0.82rem",
                    fontWeight: 600,
                    cursor: togglingStatus ? "wait" : "pointer",
                  }}
                >
                  {account.status === "ACTIVE" ? (
                    <>
                      <Pause size={15} />
                      Pause Orders
                    </>
                  ) : (
                    <>
                      <Play size={15} />
                      Resume Orders
                    </>
                  )}
                </button>

                {canManageBots && (
                <button
                  type="button"
                  disabled={togglingVisibility}
                  onClick={handleToggleVisibility}
                  className="button"
                  style={{
                    display: "inline-flex",
                    alignItems: "center",
                    gap: "6px",
                    background: account.isHidden
                      ? "rgba(245, 158, 11, 0.12)"
                      : "rgba(150, 155, 159, 0.12)",
                    border: `1px solid ${
                      account.isHidden
                        ? "rgba(245, 158, 11, 0.35)"
                        : "rgba(150, 155, 159, 0.35)"
                    }`,
                    color: account.isHidden ? "#fbbf24" : "#d4d6d8",
                    padding: "8px 14px",
                    borderRadius: "6px",
                    fontSize: "0.82rem",
                    fontWeight: 600,
                    cursor: togglingVisibility ? "wait" : "pointer",
                  }}
                >
                  {account.isHidden ? (
                    <>
                      <Eye size={15} />
                      Show to Customers
                    </>
                  ) : (
                    <>
                      <EyeOff size={15} />
                      Hide from Customers
                    </>
                  )}
                </button>
                )}
              </div>

              {/* Danger Zone */}
              {canManageBots && (
              <div
                style={{
                  marginTop: "8px",
                  paddingTop: "12px",
                  borderTop: "1px solid rgba(255, 255, 255, 0.06)",
                }}
              >
                {!confirmRemove ? (
                  <button
                    type="button"
                    onClick={() => setConfirmRemove(true)}
                    style={{
                      display: "inline-flex",
                      alignItems: "center",
                      gap: "6px",
                      background: "transparent",
                      border: "1px solid rgba(239, 68, 68, 0.3)",
                      color: "#f87171",
                      padding: "6px 12px",
                      borderRadius: "6px",
                      fontSize: "0.78rem",
                      fontWeight: 500,
                      cursor: "pointer",
                    }}
                  >
                    <Trash2 size={13} />
                    Remove Account...
                  </button>
                ) : (
                  <div
                    style={{
                      padding: "10px 12px",
                      borderRadius: "6px",
                      background: "rgba(239, 68, 68, 0.1)",
                      border: "1px solid rgba(239, 68, 68, 0.3)",
                      display: "flex",
                      alignItems: "center",
                      justifyContent: "space-between",
                      gap: "10px",
                    }}
                  >
                    <span style={{ fontSize: "0.78rem", color: "#fca5a5" }}>
                      Permanently remove {account.displayName} and clear
                      credentials?
                    </span>
                    <div style={{ display: "flex", gap: "6px" }}>
                      <button
                        type="button"
                        disabled={removing}
                        onClick={handleRemoveAccount}
                        style={{
                          background: "#ef4444",
                          color: "#fff",
                          border: "none",
                          padding: "4px 10px",
                          borderRadius: "4px",
                          fontSize: "0.75rem",
                          fontWeight: 600,
                          cursor: removing ? "wait" : "pointer",
                        }}
                      >
                        {removing ? "Removing..." : "Yes, Remove"}
                      </button>
                      <button
                        type="button"
                        onClick={() => setConfirmRemove(false)}
                        style={{
                          background: "rgba(255, 255, 255, 0.1)",
                          color: "var(--muted)",
                          border: "none",
                          padding: "4px 8px",
                          borderRadius: "4px",
                          fontSize: "0.75rem",
                          cursor: "pointer",
                        }}
                      >
                        Cancel
                      </button>
                    </div>
                  </div>
                )}
              </div>
              )}
            </div>
          </div>
        </DialogPrimitive.Content>
      </DialogPrimitive.Portal>
    </DialogPrimitive.Root>
  );
}

export function EpicAccountsExecutiveTable({
  state,
  canManageBots = true,
}: {
  state: State;
  canManageBots?: boolean;
}) {
  const router = useRouter();
  const [selectedAccountId, setSelectedAccountId] = useState<string | null>(
    null,
  );
  // Archived (deleted) accounts stay in the database for order history but
  // are never listed here.
  const [accounts, setAccounts] = useState<SellerAccount[]>(
    state.sellerAccounts.filter((a) => !a.isDeleted),
  );

  useEffect(() => {
    setAccounts(state.sellerAccounts.filter((a) => !a.isDeleted));
  }, [state.sellerAccounts]);

  function handleAccountAdded(newAcc: SellerAccount) {
    setAccounts((prev) => {
      const idx = prev.findIndex(
        (a) => a.id === newAcc.id || a.epicAccountId === newAcc.epicAccountId,
      );
      if (idx >= 0) {
        return prev.map((a, i) => (i === idx ? newAcc : a));
      }
      return [...prev, newAcc];
    });
  }
  const [syncingMap, setSyncingMap] = useState<Record<string, boolean>>({});
  const [togglingVisibilityId, setTogglingVisibilityId] = useState<
    string | null
  >(null);
  const [accountToRemove, setAccountToRemove] = useState<SellerAccount | null>(
    null,
  );
  const [removingAccount, setRemovingAccount] = useState(false);

  const selectedAccount =
    accounts.find((a) => a.id === selectedAccountId) || null;

  async function handleSyncAccount(accountId: string) {
    setSyncingMap((prev) => ({ ...prev, [accountId]: true }));
    try {
      const res = await fetch("/api/admin/epic-bot/sync", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ sellerAccountId: accountId }),
      });
      const data = await res.json();
      if (!res.ok || !data.ok) {
        throw new Error(data.error || "Failed to sync account with Epic Games");
      }

      setAccounts((prev) =>
        prev.map((acc) =>
          acc.id === accountId
            ? {
                ...acc,
                displayName: data.displayName || acc.displayName,
                vbucksBalance: data.vbucks,
                vbucksSyncedAt: data.syncedAt,
                lastCheckedAt: data.syncedAt,
                availableSlots: data.availableSlots,
                usedSlots: data.usedSlots,
                nextRecoveryText: data.nextRecoveryText,
                friendsCount: data.friendsCount,
                giftingSyncedAt: data.syncedAt,
                activeGifts:
                  data.activeGifts !== undefined
                    ? data.activeGifts
                    : acc.activeGifts,
              }
            : acc,
        ),
      );

      toast.success(
        data.message || `${data.displayName || "Account"} synced successfully!`,
      );
      router.refresh();
    } catch (err) {
      const msg = err instanceof Error ? err.message : "Sync failed";
      toast.error(msg);
    } finally {
      setSyncingMap((prev) => ({ ...prev, [accountId]: false }));
    }
  }

  async function handleToggleVisibility(
    accountId: string,
    nextHidden: boolean,
  ) {
    setTogglingVisibilityId(accountId);
    try {
      const res = await fetch("/api/admin/epic-bot/toggle-visibility", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({
          sellerAccountId: accountId,
          isHidden: nextHidden,
        }),
      });
      const data = await res.json();
      if (!res.ok || !data.ok) {
        throw new Error(data.error || "Failed to toggle visibility");
      }
      setAccounts((prev) =>
        prev.map((a) =>
          a.id === accountId
            ? {
                ...a,
                isHidden: nextHidden,
                isEnabled: !nextHidden,
                isActive: !nextHidden,
                acceptNewOrders: !nextHidden,
                status: nextHidden ? "DISABLED" : "ACTIVE",
              }
            : a,
        ),
      );
      toast.success(
        data.message ||
          (nextHidden
            ? "Account hidden from customers"
            : "Account visible to customers"),
      );
      router.refresh();
    } catch (err) {
      toast.error(
        err instanceof Error ? err.message : "Failed to toggle visibility",
      );
    } finally {
      setTogglingVisibilityId(null);
    }
  }

  async function handleConfirmRemove() {
    if (!accountToRemove) return;
    setRemovingAccount(true);
    try {
      const res = await fetch("/api/admin/epic-bot/delete", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ sellerAccountId: accountToRemove.id }),
      });
      const data = await res.json();
      if (!res.ok || !data.ok) {
        throw new Error(data.error || "Failed to remove account");
      }
      setAccounts((prev) => prev.filter((a) => a.id !== accountToRemove.id));
      if (selectedAccountId === accountToRemove.id) {
        setSelectedAccountId(null);
      }
      toast.success(
        data.message || "Epic account removed. Order history was kept.",
      );
      setAccountToRemove(null);
      router.refresh();
    } catch (err) {
      toast.error(
        err instanceof Error ? err.message : "Failed to remove account",
      );
    } finally {
      setRemovingAccount(false);
    }
  }

  function handleAccountRemoved(accountId: string) {
    setAccounts((prev) => prev.filter((a) => a.id !== accountId));
    if (selectedAccountId === accountId) {
      setSelectedAccountId(null);
    }
  }

  function handleVisibilityToggled(accountId: string, nextHidden: boolean) {
    setAccounts((prev) =>
      prev.map((a) =>
        a.id === accountId
          ? {
              ...a,
              isHidden: nextHidden,
              isEnabled: !nextHidden,
              isActive: !nextHidden,
              acceptNewOrders: !nextHidden,
              status: nextHidden ? "DISABLED" : "ACTIVE",
            }
          : a,
      ),
    );
  }

  function handleAccountSynced(data: {
    accountId: string;
    vbucks: number;
    availableSlots: number;
    usedSlots: number;
    nextRecoveryText: string | null;
    friendsCount: number;
    syncedAt: string;
    activeGifts?: Array<{
      giftedAtMs: number;
      resetsAtMs: number;
      resetsAtFormatted: string;
      toAccountId?: string;
    }> | null;
  }) {
    setAccounts((prev) =>
      prev.map((a) =>
        a.id === data.accountId
          ? {
              ...a,
              vbucksBalance: data.vbucks,
              vbucksSyncedAt: data.syncedAt,
              lastCheckedAt: data.syncedAt,
              availableSlots: data.availableSlots,
              usedSlots: data.usedSlots,
              nextRecoveryText: data.nextRecoveryText,
              friendsCount: data.friendsCount,
              giftingSyncedAt: data.syncedAt,
              activeGifts:
                data.activeGifts !== undefined
                  ? data.activeGifts
                  : a.activeGifts,
            }
          : a,
      ),
    );
  }

  function handleVbucksSynced(
    accountId: string,
    vbucks: number,
    syncedAt: string,
  ) {
    setAccounts((prev) =>
      prev.map((a) =>
        a.id === accountId
          ? {
              ...a,
              vbucksBalance: vbucks,
              vbucksSyncedAt: syncedAt,
              lastCheckedAt: syncedAt,
            }
          : a,
      ),
    );
  }

  function handleStatusToggled(
    accountId: string,
    newStatus: "ACTIVE" | "PAUSED",
  ) {
    setAccounts((prev) =>
      prev.map((a) =>
        a.id === accountId
          ? { ...a, status: newStatus, acceptNewOrders: newStatus === "ACTIVE" }
          : a,
      ),
    );
  }

  const sortedAccounts = [...accounts].sort(
    (a, b) =>
      Number(b.isPrimary) - Number(a.isPrimary) || b.priority - a.priority,
  );

  return (
    <>
      {/* Clean Top Bar */}
      <div
        className="admin-heading"
        style={{
          display: "flex",
          alignItems: "flex-start",
          justifyContent: "space-between",
          gap: "16px",
          marginBottom: "20px",
        }}
      >
        <div>
          <span className="eyebrow">FULFILLMENT EPIC ACCOUNTS</span>
          <h1 style={{ margin: "4px 0 6px" }}>Epic Accounts</h1>
          <p style={{ margin: 0, color: "var(--muted)", fontSize: "0.95rem" }}>
            Manage connected gifting accounts, monitor real V-Bucks balances,
            and track rolling 24-hour gifting quotas.
          </p>
        </div>
        {canManageBots && (
          <AddEpicAccountModal onAccountAdded={handleAccountAdded} />
        )}
      </div>

      {/* Executive Compact Table */}
      <div className="epic-table-wrapper">
        <table className="epic-table" data-custom-cards>
          <thead>
            <tr>
              <th style={{ width: "24%" }}>Epic Account</th>
              <th style={{ width: "28%" }}>Live Gifting Slots</th>
              <th style={{ width: "20%" }}>Live V-Bucks Balance</th>
              <th style={{ width: "28%", textAlign: "right" }}>
                Status & Actions
              </th>
            </tr>
          </thead>
          <tbody>
            {sortedAccounts.map((a) => {
              const pendingGifts = a.activeGifts || [];
              const effectiveAvailable =
                a.availableSlots !== null && a.availableSlots !== undefined
                  ? a.availableSlots
                  : Math.max(0, 5 - pendingGifts.length);
              const effectiveNextRecoveryText =
                a.nextRecoveryText ||
                (pendingGifts.length > 0
                  ? `Next unlocks ${pendingGifts[0].resetsAtFormatted}`
                  : "All 5 gifts ready now");
              const isSyncing = Boolean(syncingMap[a.id]);

              return (
                <tr
                  key={a.id}
                  className="epic-row"
                  onClick={() => setSelectedAccountId(a.id)}
                  tabIndex={0}
                  role="button"
                  onKeyDown={(e) => {
                    if (e.key === "Enter" || e.key === " ") {
                      setSelectedAccountId(a.id);
                    }
                  }}
                >
                  {/* Column 1: Epic Account */}
                  <td className="epic-cell epic-cell-account">
                    <div
                      style={{
                        display: "flex",
                        alignItems: "center",
                        gap: "8px",
                        flexWrap: "wrap",
                      }}
                    >
                      <strong style={{ fontSize: "0.95rem", color: "var(--text)" }}>
                        {a.displayName}
                      </strong>
                      {a.isPrimary && (
                        <span
                          style={{
                            background: "rgba(198, 243, 107, 0.2)",
                            border: "1px solid rgba(198, 243, 107, 0.4)",
                            color: "var(--accent)",
                            padding: "2px 6px",
                            borderRadius: "4px",
                            fontSize: "0.68rem",
                            fontWeight: 700,
                            letterSpacing: "0.05em",
                          }}
                        >
                          PRIMARY
                        </span>
                      )}
                    </div>
                    <div
                      style={{
                        fontSize: "0.78rem",
                        color: "var(--muted)",
                        marginTop: "2px",
                      }}
                    >
                      {a.friendsCount !== null && a.friendsCount !== undefined
                        ? `${a.friendsCount} Friends · `
                        : ""}
                      Region: {a.region || "GLOBAL"}
                    </div>
                  </td>

                  {/* Column 2: Live Gifting Allowance (Simple & Professional Visual Bar) */}
                  <td className="epic-cell" data-label="Live Gifting Slots">
                    <div
                      style={{
                        display: "flex",
                        flexDirection: "column",
                        gap: "6px",
                        minWidth: "140px",
                        maxWidth: "190px",
                      }}
                    >
                      {a.vbucksBalance !== null &&
                      a.vbucksBalance !== undefined ? (
                        <>
                          <div
                            style={{
                              display: "flex",
                              alignItems: "center",
                              justifyContent: "space-between",
                              gap: "8px",
                            }}
                          >
                            <span
                              style={{
                                fontSize: "0.82rem",
                                fontWeight: 700,
                                color:
                                  effectiveAvailable === 5
                                    ? "#34d399"
                                    : effectiveAvailable === 0
                                      ? "#f87171"
                                      : "#fbbf24",
                              }}
                            >
                              {effectiveAvailable} / 5 Slots
                            </span>
                            <span
                              style={{
                                fontSize: "0.72rem",
                                color: "var(--muted)",
                                whiteSpace: "nowrap",
                                overflow: "hidden",
                                textOverflow: "ellipsis",
                              }}
                            >
                              {effectiveAvailable === 5
                                ? "Ready"
                                : effectiveNextRecoveryText}
                            </span>
                          </div>

                          {/* Clean 5-segment mini visual bar */}
                          <div
                            style={{
                              display: "flex",
                              gap: "4px",
                              width: "100%",
                              height: "6px",
                            }}
                          >
                            {[1, 2, 3, 4, 5].map((slotIdx) => {
                              const isSlotAvail = slotIdx <= effectiveAvailable;
                              return (
                                <div
                                  key={slotIdx}
                                  title={
                                    isSlotAvail
                                      ? `Slot #${slotIdx}: Ready`
                                      : `Slot #${slotIdx}: In 24h cooldown`
                                  }
                                  style={{
                                    flex: 1,
                                    height: "100%",
                                    borderRadius: "3px",
                                    background: isSlotAvail
                                      ? "linear-gradient(90deg, #10b981, #34d399)"
                                      : "rgba(245, 158, 11, 0.35)",
                                    boxShadow: isSlotAvail
                                      ? "0 0 6px rgba(16, 185, 129, 0.3)"
                                      : "none",
                                    transition: "all 0.2s ease",
                                  }}
                                />
                              );
                            })}
                          </div>
                        </>
                      ) : (
                        <>
                          <div
                            style={{
                              display: "flex",
                              alignItems: "center",
                              justifyContent: "space-between",
                              gap: "8px",
                            }}
                          >
                            <span
                              style={{
                                fontSize: "0.82rem",
                                fontWeight: 600,
                                color: "#70777f",
                              }}
                            >
                              — Unsynced
                            </span>
                            <span
                              style={{
                                fontSize: "0.72rem",
                                color: "#70777f",
                              }}
                            >
                              Not yet synced
                            </span>
                          </div>
                          <div
                            style={{
                              display: "flex",
                              gap: "4px",
                              width: "100%",
                              height: "6px",
                            }}
                          >
                            {[1, 2, 3, 4, 5].map((slotIdx) => (
                              <div
                                key={slotIdx}
                                title={`Slot #${slotIdx}: Unsynced`}
                                style={{
                                  flex: 1,
                                  height: "100%",
                                  borderRadius: "3px",
                                  background: "rgba(255, 255, 255, 0.08)",
                                }}
                              />
                            ))}
                          </div>
                        </>
                      )}
                    </div>
                  </td>

                  {/* Column 3: Live V-Bucks Balance */}
                  <td className="epic-cell" data-label="Live V-Bucks Balance">
                    <div
                      style={{
                        fontSize: "0.95rem",
                        fontWeight: 700,
                        color:
                          a.vbucksBalance !== null &&
                          a.vbucksBalance !== undefined
                            ? "#34d399"
                            : "var(--muted)",
                        display: "flex",
                        alignItems: "center",
                        gap: "6px",
                      }}
                    >
                      <Coins size={14} />
                      {a.vbucksBalance !== null && a.vbucksBalance !== undefined
                        ? `${a.vbucksBalance.toLocaleString()} V-Bucks`
                        : "— Not synced"}
                    </div>
                    <div
                      style={{
                        fontSize: "0.72rem",
                        color: "#70777f",
                        marginTop: "2px",
                      }}
                    >
                      {a.vbucksSyncedAt
                        ? `Synced ${formatRelativeTime(a.vbucksSyncedAt)}`
                        : "Click 'Sync Now'"}
                    </div>
                  </td>

                  {/* Column 4: Status & Actions */}
                  <td className="epic-cell epic-cell-actions">
                    <div className="epic-actions">
                      <span
                        className={`epic-status status-badge ${
                          a.isHidden
                            ? "status-pending"
                            : a.status === "ACTIVE"
                              ? "status-verified"
                              : "status-failed"
                        }`}
                        style={{ fontSize: "0.72rem", padding: "2px 8px" }}
                      >
                        {a.isHidden
                          ? "Hidden"
                          : a.status === "ACTIVE"
                            ? "● Connected"
                            : "● Paused"}
                      </span>
                      {a.hasCredentials === false && (
                        <span
                          title="No device credentials are stored for this account. Reconnect it with + Add Epic Account."
                          style={{
                            fontSize: "0.72rem",
                            padding: "2px 8px",
                            borderRadius: "999px",
                            color: "#fbbf24",
                            border: "1px solid rgba(245, 158, 11, 0.4)",
                          }}
                        >
                          Needs login
                        </span>
                      )}

                      {/* Individual Hide / Unhide Icon Button */}
                      {canManageBots && (
                      <button
                        type="button"
                        disabled={togglingVisibilityId === a.id}
                        onClick={(e) => {
                          e.stopPropagation();
                          handleToggleVisibility(a.id, !a.isHidden);
                        }}
                        title={
                          a.isHidden
                            ? "Hidden from customers. Click to show to customers during checkout."
                            : "Visible to customers. Click to hide from customers during checkout."
                        }
                        className="epic-action-btn epic-action-icon"
                        aria-label={
                          a.isHidden
                            ? "Show account to customers"
                            : "Hide account from customers"
                        }
                        style={{
                          border: a.isHidden
                            ? "1px solid rgba(245, 158, 11, 0.4)"
                            : "1px solid rgba(150, 155, 159, 0.2)",
                          background: a.isHidden
                            ? "rgba(245, 158, 11, 0.15)"
                            : "rgba(255, 255, 255, 0.04)",
                          color: a.isHidden ? "#fbbf24" : "var(--muted)",
                          cursor:
                            togglingVisibilityId === a.id ? "wait" : "pointer",
                        }}
                      >
                        {a.isHidden ? <EyeOff size={14} /> : <Eye size={14} />}
                      </button>
                      )}

                      {/* Sync Button */}
                      <button
                        type="button"
                        disabled={isSyncing}
                        onClick={(e) => {
                          e.stopPropagation();
                          handleSyncAccount(a.id);
                        }}
                        title="Sync authoritative V-Bucks & gifting quota from Epic Games"
                        className="epic-action-btn epic-action-sync"
                        style={{
                          background: "rgba(16, 185, 129, 0.15)",
                          border: "1px solid rgba(16, 185, 129, 0.35)",
                          color: "#34d399",
                          cursor: isSyncing ? "wait" : "pointer",
                        }}
                      >
                        <RefreshCw
                          size={12}
                          className={isSyncing ? "animate-spin" : ""}
                        />
                        {isSyncing ? "Syncing..." : "Sync"}
                      </button>

                      {/* Individual Remove Icon Button */}
                      {canManageBots && (
                      <button
                        type="button"
                        onClick={(e) => {
                          e.stopPropagation();
                          setAccountToRemove(a);
                        }}
                        title="Remove account from Epic accounts list"
                        className="epic-action-btn epic-action-icon"
                        aria-label="Remove Epic account"
                        style={{
                          border: "1px solid rgba(239, 68, 68, 0.3)",
                          background: "rgba(239, 68, 68, 0.1)",
                          color: "#f87171",
                          cursor: "pointer",
                        }}
                      >
                        <Trash2 size={14} />
                      </button>
                      )}

                      {/* Details Link */}
                      <span
                        className="epic-action-btn epic-action-details"
                        style={{
                          color: "var(--accent)",
                          cursor: "pointer",
                        }}
                      >
                        Details
                        <ArrowRight size={13} />
                      </span>
                    </div>
                  </td>
                </tr>
              );
            })}
          </tbody>
        </table>

        {sortedAccounts.length === 0 && (
          <div
            style={{
              padding: "36px 20px",
              textAlign: "center",
              color: "var(--muted)",
            }}
          >
            <p style={{ margin: "0 0 12px", fontSize: "0.95rem" }}>
              No Epic accounts connected yet.
            </p>
            {canManageBots && (
              <AddEpicAccountModal onAccountAdded={handleAccountAdded} />
            )}
          </div>
        )}
      </div>

      {/* Account Detail Drawer */}
      <AccountDetailDrawer
        account={selectedAccount}
        state={state}
        open={Boolean(selectedAccountId)}
        onOpenChange={(open) => {
          if (!open) setSelectedAccountId(null);
        }}
        onAccountSynced={handleAccountSynced}
        onVbucksSynced={handleVbucksSynced}
        onStatusToggled={handleStatusToggled}
        onVisibilityToggled={handleVisibilityToggled}
        onAccountRemoved={handleAccountRemoved}
        canManageBots={canManageBots}
      />

      {/* Remove Account Confirmation Dialog */}
      <DialogPrimitive.Root
        open={Boolean(accountToRemove)}
        onOpenChange={(open) => {
          if (!open && !removingAccount) setAccountToRemove(null);
        }}
      >
        <DialogPrimitive.Portal>
          <DialogPrimitive.Overlay className="dialog-overlay" />
          <DialogPrimitive.Content
            className="dialog-content"
            style={{
              maxWidth: "460px",
              padding: "24px",
              background: "#1b1c1e",
              border: "1px solid rgba(239, 68, 68, 0.3)",
              borderRadius: "12px",
              boxShadow: "0 20px 40px rgba(0, 0, 0, 0.6)",
            }}
          >
            <div
              style={{
                display: "flex",
                alignItems: "center",
                gap: "10px",
                marginBottom: "12px",
              }}
            >
              <div
                style={{
                  width: "36px",
                  height: "36px",
                  borderRadius: "50%",
                  background: "rgba(239, 68, 68, 0.15)",
                  color: "#f87171",
                  display: "flex",
                  alignItems: "center",
                  justifyContent: "center",
                }}
              >
                <Trash2 size={18} />
              </div>
              <DialogPrimitive.Title
                style={{
                  fontSize: "1.15rem",
                  fontWeight: 700,
                  color: "var(--text)",
                  margin: 0,
                }}
              >
                Remove Epic Account
              </DialogPrimitive.Title>
            </div>

            <DialogPrimitive.Description
              style={{
                fontSize: "0.88rem",
                color: "var(--muted)",
                lineHeight: 1.5,
                marginBottom: "20px",
              }}
            >
              Are you sure you want to remove{" "}
              <strong style={{ color: "var(--text)" }}>
                {accountToRemove?.displayName}
              </strong>
              ? Its login credentials will be cleared and it will be removed
              from the accounts list, checkout, and order fulfillment. Past
              orders and friendship history are kept.
            </DialogPrimitive.Description>

            <div
              style={{
                display: "flex",
                justifyContent: "flex-end",
                gap: "10px",
              }}
            >
              <button
                type="button"
                className="epic-confirm-btn"
                disabled={removingAccount}
                onClick={() => setAccountToRemove(null)}
                style={{
                  background: "rgba(255, 255, 255, 0.08)",
                  border: "1px solid rgba(255, 255, 255, 0.15)",
                  color: "#d4d6d8",
                  padding: "8px 16px",
                  borderRadius: "6px",
                  fontSize: "0.85rem",
                  fontWeight: 500,
                  cursor: "pointer",
                }}
              >
                Cancel
              </button>
              <button
                type="button"
                className="epic-confirm-btn"
                disabled={removingAccount}
                onClick={handleConfirmRemove}
                style={{
                  background: "#ef4444",
                  border: "1px solid #dc2626",
                  color: "#ffffff",
                  padding: "8px 16px",
                  borderRadius: "6px",
                  fontSize: "0.85rem",
                  fontWeight: 600,
                  cursor: removingAccount ? "wait" : "pointer",
                  display: "inline-flex",
                  alignItems: "center",
                  gap: "6px",
                }}
              >
                {removingAccount && (
                  <RefreshCw size={14} className="animate-spin" />
                )}
                {removingAccount ? "Removing..." : "Yes, Remove Account"}
              </button>
            </div>
          </DialogPrimitive.Content>
        </DialogPrimitive.Portal>
      </DialogPrimitive.Root>
    </>
  );
}
