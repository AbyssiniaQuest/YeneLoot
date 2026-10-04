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
  HelpCircle,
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
import type {
  PublicBotFriendship,
  PublicFriendshipCheck,
  PublicGiftDelivery,
} from "@/lib/friendship-check";

export type LinkedIdentityInput = {
  platformId: string;
  username: string;
  customPlatformName?: string;
};

export type BotFriendshipDetail = PublicBotFriendship;
export type FriendshipCheckState = PublicFriendshipCheck;

const waitPolicy = (hours: number) =>
  `Epic Games requires ${hours} hours of friendship before gifts can be received. You can place your order now. We deliver once the ${hours} hours have passed and your payment is verified, as long as the item is still available.`;

export function GamingIdentityFields({
  epic,
  setEpic,
  linked,
  setLinked,
  platforms,
  requirements,
  settings,
  productType,
  productId,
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
  productId?: string;
  activeBots?: Array<{
    id: string;
    label: string;
    displayName: string;
    isPrimary?: boolean;
  }>;
  onFriendshipCheck?: (
    status: FriendshipCheckState["status"] | null,
    bestBot?: BotFriendshipDetail | null,
    delivery?: PublicGiftDelivery | null,
  ) => void;
}) {
  const epicPlatform = platforms.find((p) => p.code === "EPIC"),
    available = platforms.filter(
      (p) => p.code !== "EPIC" && allowedIdentity(p, requirements),
    );
  // Friend-our-account steps and the live Epic check only apply to products
  // that are gifted from one of our accounts. Games delivered another way
  // never ask the shopper to befriend a bot.
  const giftFlow =
    productType === "FORTNITE_GIFT" || requirements.requireFriendRequest;
  const requiredHours = (hours?: number) => hours ?? 48;

  const [checkResult, setCheckResult] = useState<FriendshipCheckState | null>(null);
  const [checking, setChecking] = useState(false);
  const [checkError, setCheckError] = useState<string | null>(null);
  const [copiedBot, setCopiedBot] = useState<string | null>(null);

  // Every change to the typed name starts a brand new live lookup against Epic.
  // The previous answer is dropped at once, so a result for one name can never
  // sit next to (or unlock checkout for) a different name.
  const trimmedEpic = epic.trim();
  useEffect(() => {
    const clearTimer = setTimeout(() => {
      setCheckResult(null);
      setCheckError(null);
      onFriendshipCheck?.(null, null, null);
      setChecking(giftFlow && trimmedEpic.length >= 3);
    }, 0);
    if (!giftFlow || trimmedEpic.length < 3)
      return () => {
        clearTimeout(clearTimer);
      };

    // A newer keystroke cancels the previous lookup so a slow, stale answer
    // can never overwrite the badge for the name currently typed.
    const controller = new AbortController();
    const timer = setTimeout(async () => {
      setChecking(true);
      try {
        const res = await fetch("/api/epic/check-friendship", {
          method: "POST",
          headers: { "Content-Type": "application/json" },
          body: JSON.stringify({
            customerEpicUsername: trimmedEpic,
            ...(productType === "FORTNITE_GIFT" && productId
              ? { productType, productId }
              : {}),
          }),
          cache: "no-store",
          signal: controller.signal,
        });
        if (res.ok) {
          const data: FriendshipCheckState = await res.json();
          setCheckResult(data);
          onFriendshipCheck?.(
            data.status ?? null,
            data.bestBot ?? null,
            data.delivery ?? null,
          );
        } else {
          const data = await res.json().catch(() => null);
          setCheckResult(null);
          setCheckError(
            typeof data?.error === "string"
              ? data.error
              : "We could not verify your Epic friendship right now. You can still place your order.",
          );
          onFriendshipCheck?.(null, null, null);
        }
      } catch (error) {
        if (controller.signal.aborted) return;
        void error;
        setCheckResult(null);
        setCheckError(
          "We could not reach the friendship checker. Check your connection; you can still place your order.",
        );
        onFriendshipCheck?.(null, null, null);
      } finally {
        if (!controller.signal.aborted) setChecking(false);
      }
    }, 400);

    return () => {
      clearTimeout(clearTimer);
      clearTimeout(timer);
      controller.abort();
    };
  }, [trimmedEpic, giftFlow, productType, productId]); // eslint-disable-line react-hooks/exhaustive-deps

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

  // The bot accounts to add: just names, nothing about their internal capacity.
  const displayBots = !giftFlow
    ? []
    : activeBots.length > 0
      ? activeBots.map((b) => ({ id: b.id, displayName: b.displayName }))
      : checkResult?.bots?.map((b) => ({
          id: b.botId,
          displayName: b.botUsername,
        })) || [];

  const botName = checkResult?.bestBot?.botUsername || checkResult?.botUsername;
  // Friends for 48h+ but no gifting slot free right now: never shown as "Ready".
  const quotaFull =
    checkResult?.status === "ELIGIBLE" &&
    !(checkResult.bestBot?.deliveryReady ?? checkResult.deliveryReady);
  // Per-bot breakdown only when it adds information: several bots, at least one
  // of which Epic could actually answer for.
  const breakdown =
    checkResult &&
    checkResult.status !== "USER_NOT_FOUND" &&
    checkResult.bots &&
    checkResult.bots.length > 1 &&
    checkResult.bots.some((b) => b.status !== "SERVICE_UNAVAILABLE")
      ? checkResult.bots
      : null;

  return (
    <section className="form-stack">
      {/* 1. Copyable Bot Account Cards at top: the name and a Copy button only */}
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

      {/* 3. Live friendship status: one banner, plus a clean per-bot list */}
      {checking && (
        <div
          className="epic-status-badge status-checking"
          role="status"
          data-testid="epic-friendship-status"
          data-status="CHECKING"
        >
          <div className="epic-status-header">
            <Loader2 size={16} className="animate-spin" />
            <span>Checking Epic Games friendship status…</span>
          </div>
        </div>
      )}

      {!checking && checkError && !checkResult && (
        <div
          className="epic-status-badge status-not-found"
          role="status"
          data-testid="epic-friendship-status"
          data-status="ERROR"
        >
          <div className="epic-status-header">
            <AlertCircle size={16} />
            <span>Friendship check unavailable</span>
          </div>
          <p>{checkError}</p>
        </div>
      )}

      {!checking && checkResult && (
        <>
          {checkResult.status === "ELIGIBLE" && !quotaFull && (
            <div
              className="epic-status-badge status-eligible"
              role="status"
              data-testid="epic-friendship-status"
              data-status="ELIGIBLE"
            >
              <div className="epic-status-header">
                <CheckCircle2 size={16} />
                <span>
                  {`You are friends with ${botName}! Ready for delivery.`}
                </span>
              </div>
              <p>
                You meet Epic Games&apos; gifting requirement. We deliver your
                item once your payment is verified.
              </p>
            </div>
          )}

          {checkResult.status === "ELIGIBLE" && quotaFull && (
            <div
              className="epic-status-badge status-waiting"
              role="status"
              data-testid="epic-friendship-status"
              data-status="ELIGIBLE"
              data-quota="FULL"
            >
              <div className="epic-status-header">
                <Clock size={16} />
                <span>
                  {`You are friends with ${botName}, but its daily gifting quota (${checkResult.bestBot?.maxSlots ?? 5}/${checkResult.bestBot?.maxSlots ?? 5}) is currently reached.`}
                </span>
              </div>
              <p>
                {`Your order will be delivered ${checkResult.bestBot?.nextResetFormatted ?? "soon"} when the next slot recovers.`}
              </p>
            </div>
          )}

          {checkResult.status === "WAITING_PERIOD" && (
            <div
              className="epic-status-badge status-waiting"
              role="status"
              data-testid="epic-friendship-status"
              data-status="WAITING_PERIOD"
            >
              <div className="epic-status-header">
                <Clock size={16} />
                <span>
                  {checkResult.autoAccepted
                    ? `Friend request detected and accepted! ${requiredHours(checkResult.requiredHours)}h cooldown started`
                    : `Friends with ${botName} for ${checkResult.elapsedHours ?? 0}h — ${checkResult.hoursRemaining ?? requiredHours(checkResult.requiredHours)}h remaining until gifting unlocks.`}
                </span>
              </div>
              <p>{waitPolicy(requiredHours(checkResult.requiredHours))}</p>
            </div>
          )}

          {checkResult.status === "PENDING_REQUEST" && (
            <div
              className="epic-status-badge status-pending"
              role="status"
              data-testid="epic-friendship-status"
              data-status="PENDING_REQUEST"
            >
              <div className="epic-status-header">
                <UserCheck size={16} />
                <span>
                  {checkResult.requestDirection === "OUTGOING"
                    ? `${botName} sent you a friend request.`
                    : `Friend request received by ${botName}.`}
                </span>
              </div>
              <p>
                {checkResult.requestDirection === "OUTGOING"
                  ? `Accept it in Epic Games Launcher or Fortnite to start the ${requiredHours(checkResult.requiredHours)}-hour countdown.`
                  : "We are accepting it now. Check again in a moment."}
              </p>
            </div>
          )}

          {checkResult.status === "NOT_FRIENDS" && (
            <div
              className="epic-status-badge status-not-friends"
              role="status"
              data-testid="epic-friendship-status"
              data-status="NOT_FRIENDS"
            >
              <div className="epic-status-header">
                <UserPlus size={16} />
                <span>
                  Not friends yet. Please add our bot account above on Epic Games / Fortnite to start.
                </span>
              </div>
              <p>
                Once you send the request we accept it automatically and the {requiredHours(checkResult.requiredHours)}-hour countdown begins.
              </p>
            </div>
          )}

          {checkResult.status === "SERVICE_UNAVAILABLE" && (
            <div
              className="epic-status-badge status-not-found"
              role="status"
              data-testid="epic-friendship-status"
              data-status="SERVICE_UNAVAILABLE"
            >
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
            <div
              className="epic-status-badge status-not-found"
              role="status"
              data-testid="epic-friendship-status"
              data-status="USER_NOT_FOUND"
            >
              <div className="epic-status-header">
                <AlertCircle size={16} />
                <span>Epic Games account not found. Please check spelling.</span>
              </div>
              <p>
                Ensure you are entering your public Epic Display Name (not your console gamer tag or email).
              </p>
            </div>
          )}

          {/* When this item can reach the shopper, or why it can't */}
          {checkResult.delivery?.message &&
            !(quotaFull && checkResult.delivery.verdict === "SCHEDULED") && (
            <div
              className={`gift-delivery-notice ${checkResult.delivery.verdict === "TOO_LATE" ? "blocked" : checkResult.delivery.verdict === "UNKNOWN" ? "warn" : ""}`}
              role="status"
              data-testid="gift-delivery-notice"
              data-verdict={checkResult.delivery.verdict}
            >
              <span>{checkResult.delivery.message}</span>
            </div>
          )}

          {/* An answer from saved records, not from Epic itself */}
          {checkResult.live === false && (
            <p
              className="epic-stale-note"
              data-testid="epic-stale-note"
              style={{ margin: 0, fontSize: "0.76rem", color: "var(--muted)" }}
            >
              ℹ️ Status shown from our last saved record, not a live check with Epic.
            </p>
          )}

          {/* Several bots: each one's friendship status, nothing else */}
          {breakdown && (
            <ul
              className="epic-bot-breakdown-list"
              aria-label="Friendship status with each of our accounts"
            >
              {breakdown.map((b) => (
                <li key={b.botId} className="epic-bot-breakdown-item">
                  <strong>{b.botUsername}</strong>
                  {b.status === "ELIGIBLE" && b.deliveryReady !== false && (
                    <span className="epic-pill pill-eligible">
                      <CheckCircle2 size={12} /> Ready
                    </span>
                  )}
                  {b.status === "ELIGIBLE" && b.deliveryReady === false && (
                    <span className="epic-pill pill-waiting">
                      <Clock size={12} /> Full
                      {b.nextSlotOpensIn
                        ? ` (Slot opens in ${b.nextSlotOpensIn})`
                        : ""}
                    </span>
                  )}
                  {b.status === "WAITING_PERIOD" && (
                    <span className="epic-pill pill-waiting">
                      <Clock size={12} /> {b.hoursRemaining ?? requiredHours(checkResult.requiredHours)}h wait
                    </span>
                  )}
                  {b.status === "PENDING_REQUEST" && (
                    <span className="epic-pill pill-waiting">
                      <UserCheck size={12} /> Pending
                    </span>
                  )}
                  {b.status === "NOT_FRIENDS" && (
                    <span className="epic-pill pill-not-friends">
                      <UserPlus size={12} /> Not added
                    </span>
                  )}
                  {b.status === "SERVICE_UNAVAILABLE" && (
                    <span className="epic-pill pill-not-friends">
                      <HelpCircle size={12} /> Unverified
                    </span>
                  )}
                </li>
              ))}
            </ul>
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
