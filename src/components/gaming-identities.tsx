"use client";
import { useState, useEffect, useRef } from "react";
import { toast } from "sonner";
import { copyText } from "@/lib/clipboard";
import {
  CheckCircle2,
  Clock,
  UserPlus,
  UserCheck,
  AlertCircle,
  AlertTriangle,
  Copy,
  Check,
  Loader2,
} from "lucide-react";
import type {
  GamingIdentityPlatform,
  RequirementFlags,
} from "@/lib/epic-types";
import type { OrderType, Settings } from "@/lib/types";
import { allowedIdentity } from "@/lib/epic-workflow";

export type LinkedIdentityInput = {
  platformId: string;
  username: string;
  customPlatformName?: string;
};

export type BotFriendshipDetail = {
  botId: string;
  botUsername: string;
  botAccountId?: string;
  status:
    | "ELIGIBLE"
    | "WAITING_PERIOD"
    | "PENDING_REQUEST"
    | "NOT_FRIENDS"
    | "USER_NOT_FOUND"
    | "SERVICE_UNAVAILABLE";
  elapsedHours?: number;
  hoursRemaining?: number;
  requestDirection?: "INCOMING" | "OUTGOING";
  autoAccepted?: boolean;
  effectiveSlots: number;
  maxSlots: number;
  nextRecoveryText: string | null;
  message?: string;
};

export type FriendshipCheckState = {
  status:
    | "ELIGIBLE"
    | "WAITING_PERIOD"
    | "PENDING_REQUEST"
    | "NOT_FRIENDS"
    | "USER_NOT_FOUND"
    | "SERVICE_UNAVAILABLE";
  customerEpicUsername: string;
  botUsername: string;
  botAccountId?: string;
  elapsedHours?: number;
  hoursRemaining?: number;
  requestDirection?: "INCOMING" | "OUTGOING";
  autoAccepted?: boolean;
  gifting?: {
    giftingAvailable: boolean;
    remainingSlots: number;
    maxSlots?: number;
    nextAvailableSlotInHours: number | null;
    message: string | null;
  };
  message?: string;
  bots?: BotFriendshipDetail[];
  bestBot?: BotFriendshipDetail;
  recommendation?: string;
  allBotsUnadded?: boolean;
  hasAnyEligibleBot?: boolean;
};

export function GamingIdentityFields({
  epic,
  setEpic,
  linked,
  setLinked,
  platforms,
  requirements,
  settings,
  productType,
  activeBots = [],
  onFriendshipCheck,
}: {
  epic: string;
  setEpic: (v: string) => void;
  linked: LinkedIdentityInput[];
  setLinked: (v: LinkedIdentityInput[]) => void;
  platforms: GamingIdentityPlatform[];
  requirements: RequirementFlags;
  settings: Settings;
  productType?: OrderType;
  activeBots?: Array<{
    id: string;
    label: string;
    displayName: string;
    availableSlots?: number | null;
    nextRecoveryText?: string | null;
    isPrimary?: boolean;
  }>;
  onFriendshipCheck?: (
    status: FriendshipCheckState["status"] | null,
    bestBot?: BotFriendshipDetail | null,
  ) => void;
}) {
  const epicPlatform = platforms.find((p) => p.code === "EPIC"),
    available = platforms.filter(
      (p) => p.code !== "EPIC" && allowedIdentity(p, requirements),
    );

  const [checkResult, setCheckResult] = useState<FriendshipCheckState | null>(null);
  const [checking, setChecking] = useState(false);
  const [checkError, setCheckError] = useState<string | null>(null);
  const [copiedBot, setCopiedBot] = useState<string | null>(null);

  useEffect(() => {
    const trimmed = epic.trim();
    if (trimmed.length < 3) {
      const resetTimer = setTimeout(() => {
        setCheckResult(null);
        setCheckError(null);
        setChecking(false);
        onFriendshipCheck?.(null, null);
      }, 0);
      return () => clearTimeout(resetTimer);
    }

    // A newer keystroke cancels the previous lookup so a slow, stale answer
    // can never overwrite the badge for the name currently typed.
    const controller = new AbortController();
    const timer = setTimeout(async () => {
      setChecking(true);
      setCheckError(null);
      try {
        const res = await fetch("/api/epic/check-friendship", {
          method: "POST",
          headers: { "Content-Type": "application/json" },
          body: JSON.stringify({ customerEpicUsername: trimmed }),
          signal: controller.signal,
        });
        if (res.ok) {
          const data = await res.json();
          setCheckResult(data);
          onFriendshipCheck?.(data.status ?? null, data.bestBot ?? null);
        } else {
          const data = await res.json().catch(() => null);
          setCheckResult(null);
          setCheckError(
            typeof data?.error === "string"
              ? data.error
              : "We could not verify your Epic friendship right now. You can still place your order.",
          );
          onFriendshipCheck?.(null, null);
        }
      } catch (error) {
        if (controller.signal.aborted) return;
        void error;
        setCheckResult(null);
        setCheckError(
          "We could not reach the friendship checker. Check your connection; you can still place your order.",
        );
        onFriendshipCheck?.(null, null);
      } finally {
        if (!controller.signal.aborted) setChecking(false);
      }
    }, 400);

    return () => {
      clearTimeout(timer);
      controller.abort();
    };
  }, [epic]); // eslint-disable-line react-hooks/exhaustive-deps

  const copyTimer = useRef<ReturnType<typeof setTimeout> | null>(null);
  useEffect(
    () => () => {
      if (copyTimer.current) clearTimeout(copyTimer.current);
    },
    [],
  );
  const handleCopyBot = (botName: string) => {
    if (!botName) return;
    // Show "Copied" on the very tap; the clipboard write finishes right after.
    setCopiedBot(botName);
    if (copyTimer.current) clearTimeout(copyTimer.current);
    copyTimer.current = setTimeout(() => setCopiedBot(null), 2000);
    void copyText(botName).then((ok) => {
      if (!ok) {
        setCopiedBot(null);
        toast.error("Copy failed. Press and hold the name to copy it.");
      }
    });
  };

  // Determine which bots to display in top helper cards
  const displayBots =
    activeBots.length > 0
      ? activeBots
      : checkResult?.bots?.map((b) => ({
          id: b.botId,
          label: b.botUsername,
          displayName: b.botUsername,
          availableSlots: b.effectiveSlots,
          nextRecoveryText: b.nextRecoveryText,
          isPrimary: false,
        })) || [];

  return (
    <section className="form-stack">
      {/* 1. Copyable Bot Account Cards at top */}
      {displayBots.length > 0 && (
        <div className="epic-bot-intro-card">
          <div className="epic-bot-intro-header">
            <UserPlus size={16} className="text-cyan-400" />
            <span>Step 1: Add our Epic Account(s) on Epic Games / Fortnite</span>
          </div>
          <p style={{ margin: 0, fontSize: "0.78rem", color: "var(--muted)" }}>
            Fortnite gifts can only be delivered to friends. Copy our Epic account username and send a friend request in Epic Games Launcher or Fortnite:
          </p>
          <div className="epic-bot-cards-grid">
            {displayBots.map((bot) => (
              <div key={bot.id} className="epic-bot-card">
                <div className="epic-bot-card-info">
                  <span className="epic-bot-card-name">{bot.displayName}</span>
                  <span className="epic-bot-card-slots">
                    {typeof bot.availableSlots === "number"
                      ? `${bot.availableSlots}/5 daily gift slots ready`
                      : "Daily gift slots ready"}
                  </span>
                </div>
                <button
                  type="button"
                  className={`epic-bot-copy-btn${copiedBot === bot.displayName ? " is-copied" : ""}`}
                  onClick={() => handleCopyBot(bot.displayName)}
                  aria-label={`Copy ${bot.displayName}`}
                  aria-live="polite"
                >
                  {copiedBot === bot.displayName ? (
                    <Check size={14} />
                  ) : (
                    <Copy size={14} />
                  )}
                  <span>
                    {copiedBot === bot.displayName ? "Copied! ✓" : "Copy"}
                  </span>
                </button>
              </div>
            ))}
          </div>
        </div>
      )}

      {/* 2. Customer Epic Display Name Input */}
      <label>
        {epicPlatform?.name ?? "Epic Games"} Display Name{" "}
        {requirements.requireEpicUsername ? "*" : "(optional)"}
        <input
          aria-label="Epic Games Display Name"
          value={epic}
          onChange={(e) => setEpic(e.target.value)}
          placeholder={epicPlatform?.placeholder ?? "ExampleEpicName"}
          required={requirements.requireEpicUsername}
          minLength={3}
          maxLength={32}
          autoComplete="off"
        />
        <small>{settings.epicNameHelp}</small>
      </label>

      {/* 3. Live Friendship Verification Status Badges */}
      {checking && (
        <div className="epic-status-badge status-checking">
          <div className="epic-status-header">
            <Loader2 size={16} className="animate-spin" />
            <span>Checking Epic Games friendship status…</span>
          </div>
        </div>
      )}

      {!checking && checkError && !checkResult && (
        <div className="epic-status-badge status-not-found" role="status">
          <div className="epic-status-header">
            <AlertCircle size={16} />
            <span>Friendship check unavailable</span>
          </div>
          <p>{checkError}</p>
        </div>
      )}

      {!checking && checkResult && (
        <>
          {checkResult.status === "ELIGIBLE" && (
            <div
              className={`epic-status-badge ${
                checkResult.bestBot?.effectiveSlots === 0 ||
                (checkResult.gifting && !checkResult.gifting.giftingAvailable)
                  ? "status-waiting"
                  : "status-eligible"
              }`}
            >
              <div className="epic-status-header">
                {checkResult.bestBot?.effectiveSlots === 0 ||
                (checkResult.gifting && !checkResult.gifting.giftingAvailable) ? (
                  <Clock size={16} />
                ) : (
                  <CheckCircle2 size={16} />
                )}
                <span>
                  {checkResult.bestBot?.effectiveSlots === 0 ||
                  (checkResult.gifting && !checkResult.gifting.giftingAvailable)
                    ? `Verified Friend with ${checkResult.bestBot?.botUsername || checkResult.botUsername} — Daily slots limit reached`
                    : `You are already friends with ${checkResult.bestBot?.botUsername || checkResult.botUsername}! Ready for immediate delivery.`}
                </span>
              </div>
              <p>
                {checkResult.bestBot?.effectiveSlots === 0 ||
                (checkResult.gifting && !checkResult.gifting.giftingAvailable)
                  ? checkResult.message ||
                    "Today's 5/5 instant gift slots are currently full. You can place your order now, and delivery will queue automatically once the daily reset clears."
                  : `You meet all Epic Games gifting requirements (friends for ${checkResult.elapsedHours ?? 48}h). Your items will be gifted as soon as payment is confirmed.`}
              </p>
            </div>
          )}

          {checkResult.status === "WAITING_PERIOD" && (
            <div className="epic-status-badge status-waiting">
              <div className="epic-status-header">
                <Clock size={16} />
                <span>
                  Friends for {checkResult.elapsedHours ?? 0}h — {checkResult.hoursRemaining ?? 48}h remaining until gifting unlocks.
                </span>
              </div>
              <p>
                Epic Games enforces a 48-hour friendship policy before gifts can be received. You can place your order now, and our system will deliver it as soon as the timer completes.
              </p>
            </div>
          )}

          {checkResult.status === "PENDING_REQUEST" && (
            <div className="epic-status-badge status-pending">
              <div className="epic-status-header">
                <UserCheck size={16} />
                <span>
                  Friend request pending ({checkResult.requestDirection === "OUTGOING" ? "sent to your account" : "received"}).
                </span>
              </div>
              <p>
                Please check your Epic Games Launcher or Fortnite friend notifications to accept friendship with <strong>{checkResult.botUsername}</strong>.
              </p>
            </div>
          )}

          {checkResult.status === "NOT_FRIENDS" && (
            <div className="epic-status-badge status-not-friends">
              <div className="epic-status-header">
                <UserPlus size={16} />
                <span>Not friends yet with {checkResult.botUsername}.</span>
              </div>
              <p>
                Send a friend request to our Epic account on Epic Games to begin the 48-hour gifting countdown:
              </p>
              <div className="epic-bot-copy-row">
                <button
                  type="button"
                  className={`epic-bot-copy-btn${copiedBot === checkResult.botUsername ? " is-copied" : ""}`}
                  onClick={() => handleCopyBot(checkResult.botUsername)}
                  aria-live="polite"
                >
                  {copiedBot === checkResult.botUsername ? (
                    <Check size={14} />
                  ) : (
                    <Copy size={14} />
                  )}
                  <span>
                    {copiedBot === checkResult.botUsername
                      ? "Copied! ✓"
                      : `Copy "${checkResult.botUsername}"`}
                  </span>
                </button>
              </div>
            </div>
          )}

          {checkResult.status === "SERVICE_UNAVAILABLE" && (
            <div className="epic-status-badge status-not-found" role="status">
              <div className="epic-status-header">
                <AlertCircle size={16} />
                <span>Friendship check unavailable</span>
              </div>
              <p>
                {checkResult.message ||
                  "We could not verify your friendship right now. You can still place your order."}
              </p>
            </div>
          )}

          {checkResult.status === "USER_NOT_FOUND" && (
            <div className="epic-status-badge status-not-found">
              <div className="epic-status-header">
                <AlertCircle size={16} />
                <span>Epic Games account not found. Please check spelling.</span>
              </div>
              <p>
                Ensure you are entering your public Epic Display Name (not your console gamer tag or email).
              </p>
            </div>
          )}

          {/* Truthful Multi-Bot Recommendation Notice (Never falsely claims instant delivery for unadded bots) */}
          {checkResult.recommendation &&
            checkResult.status !== "SERVICE_UNAVAILABLE" && (
            <div className="epic-recommendation-box">
              <AlertCircle size={16} />
              <span>{checkResult.recommendation}</span>
            </div>
          )}

          {/* Multi-Bot Breakdown Details */}
          {checkResult.bots && checkResult.bots.length > 1 && (
            <div className="epic-bot-breakdown-list">
              {checkResult.bots.map((b) => (
                <div key={b.botId} className="epic-bot-breakdown-item">
                  <div style={{ display: "flex", alignItems: "center", gap: "8px" }}>
                    <strong style={{ color: "var(--text)" }}>{b.botUsername}</strong>
                    <span style={{ color: "var(--muted)", fontSize: "0.75rem" }}>
                      ({b.effectiveSlots}/5 slots)
                    </span>
                  </div>
                  <div>
                    {b.status === "ELIGIBLE" && (
                      <span className="epic-pill pill-eligible">
                        <CheckCircle2 size={12} /> Ready
                      </span>
                    )}
                    {b.status === "WAITING_PERIOD" && (
                      <span className="epic-pill pill-waiting">
                        <Clock size={12} /> {b.hoursRemaining}h wait
                      </span>
                    )}
                    {b.status === "PENDING_REQUEST" && (
                      <span className="epic-pill pill-waiting">
                        <UserCheck size={12} /> Pending
                      </span>
                    )}
                    {b.status === "NOT_FRIENDS" && (
                      <button
                        type="button"
                        className="epic-pill pill-not-friends"
                        onClick={() => handleCopyBot(b.botUsername)}
                        style={{ cursor: "pointer", border: "none" }}
                      >
                        {copiedBot === b.botUsername ? (
                          <Check size={12} />
                        ) : (
                          <Copy size={12} />
                        )}
                        <span>{copiedBot === b.botUsername ? "Copied" : "Add"}</span>
                      </button>
                    )}
                  </div>
                </div>
              ))}
            </div>
          )}

          {/* Daily 5/5 Gifting Limit Warning */}
          {checkResult.gifting &&
            !checkResult.gifting.giftingAvailable &&
            !checkResult.recommendation && (
              <div className="epic-quota-notice">
                <AlertTriangle size={16} />
                <span>
                  Today&apos;s instant gifting slots are full. You can place your order now, and delivery will queue automatically once the daily reset clears{checkResult.gifting.nextAvailableSlotInHours ? ` (approx. ${checkResult.gifting.nextAvailableSlotInHours}h)` : ""}.
                </span>
              </div>
            )}
        </>
      )}

      {/* 4. Linked Platform Usernames (Strictly hidden for FORTNITE_GIFT orders to prevent customer confusion) */}
      {productType !== "FORTNITE_GIFT" && available.length > 0 && (
        <div className="linked-identities">
          <h3>
            Linked Platform Usernames <small>Optional</small>
          </h3>
          <p className="help-text">{settings.linkedNamesDisclaimer}</p>
          {linked.map((identity, index) => {
            const platform = available.find(
              (p) => p.id === identity.platformId,
            );
            if (!platform) return null;
            const update = (patch: Partial<LinkedIdentityInput>) =>
              setLinked(
                linked.map((r, i) => (i === index ? { ...r, ...patch } : r)),
              );
            return (
              <div className="linked-identity-row" key={platform.id}>
                {platform.code === "OTHER" && (
                  <label>
                    Platform Name
                    <input
                      value={identity.customPlatformName ?? ""}
                      onChange={(e) =>
                        update({ customPlatformName: e.target.value })
                      }
                      maxLength={100}
                      required={Boolean(identity.username)}
                    />
                  </label>
                )}
                <label>
                  {platform.name} Username
                  <input
                    value={identity.username}
                    onChange={(e) => update({ username: e.target.value })}
                    placeholder={platform.placeholder}
                    maxLength={64}
                    autoComplete="off"
                  />
                </label>
                <button
                  type="button"
                  className="button button-ghost"
                  onClick={() =>
                    setLinked(linked.filter((_, i) => i !== index))
                  }
                  aria-label={`Remove ${platform.name}`}
                >
                  Remove
                </button>
              </div>
            );
          })}
          <label>
            Add Another Platform
            <select
              aria-label="Add Another Platform"
              value=""
              onChange={(e) => {
                if (e.target.value)
                  setLinked([
                    ...linked,
                    { platformId: e.target.value, username: "" },
                  ]);
              }}
            >
              <option value="">Choose a linked platform</option>
              {available
                .filter((p) => !linked.some((i) => i.platformId === p.id))
                .map((p) => (
                  <option key={p.id} value={p.id}>
                    {p.name}
                  </option>
                ))}
            </select>
          </label>
        </div>
      )}
    </section>
  );
}
