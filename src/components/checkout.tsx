"use client";
import type { CartLine } from "@/lib/workflow-types";
import { useState, useEffect } from "react";
import { useRouter } from "next/navigation";
import { toast } from "sonner";
import { ZodError } from "zod";
import { ArrowRight, LockKeyhole, Check } from "lucide-react";
import { checkoutSchema, type CheckoutInput } from "@/lib/validation";
import type {
  OrderType,
  Settings,
  PaymentMethod,
  FulfillmentMode,
} from "@/lib/types";
import type {
  GamingIdentityPlatform,
  RequirementFlags,
} from "@/lib/epic-types";
import { customerText } from "@/lib/epic-defaults";
import { allowedIdentity } from "@/lib/epic-workflow";
import { formatEat, giftWaitHours } from "@/lib/gift-schedule";
import type {
  PublicGiftDelivery,
  PublicGiftWindow,
} from "@/lib/friendship-check";
import {
  GamingIdentityFields,
  type LinkedIdentityInput,
  type BotFriendshipDetail,
} from "./gaming-identities";
import { etb } from "@/lib/utils";
import { fetchJson } from "@/lib/client-fetch";
import { Button } from "./ui/button";
import { useCart } from "./cart";
export { CopyButton } from "./copyable-value";
export function CheckoutForm({
  product,
  type,
  settings,
  platforms,
  requirements,
  demo,
  cartLines,
  onRequestSaved,
  savedAccounts = [],
  activeBots = [],
  giftWindow = null,
}: {
  product: {
    id: string;
    title: string;
    total: number;
    mode: FulfillmentMode;
    instructions: string;
  };
  type: OrderType;
  settings: Settings;
  platforms: GamingIdentityPlatform[];
  requirements: RequirementFlags;
  savedAccounts?: LinkedIdentityInput[];
  activeBots?: Array<{
    id: string;
    label: string;
    displayName: string;
    isPrimary?: boolean;
  }>;
  /** What the server knows about delivering this offer before it ends. */
  giftWindow?: PublicGiftWindow | null;
  demo: boolean;
  cartLines?: CartLine[];
  onRequestSaved?: () => void;
}) {
  const draftStorageKey = `yeneloot_checkout_draft_${type}_${product.id}`;
  const getDraftSnapshot = () => {
    if (typeof window === "undefined") return null;
    try {
      const saved = sessionStorage.getItem(draftStorageKey);
      return saved ? JSON.parse(saved) : null;
    } catch {
      return null;
    }
  };
  const defaultEpic =
    savedAccounts.find(
      (a) => platforms.find((p) => p.id === a.platformId)?.code === "EPIC",
    )?.username || "";
  const defaultLinked = savedAccounts.filter((a) =>
    platforms.some(
      (p) =>
        p.id === a.platformId &&
        p.code !== "EPIC" &&
        allowedIdentity(p, requirements),
    ),
  );

  const cart = useCart(),
    router = useRouter(),
    [busy, setBusy] = useState(false),
    [error, setError] = useState(""),
    [epic, setEpic] = useState(() => getDraftSnapshot()?.epic || defaultEpic),
    [linked, setLinked] = useState<LinkedIdentityInput[]>(
      () => getDraftSnapshot()?.linked || defaultLinked,
    ),
    [draft, setDraft] = useState<CheckoutInput | null>(
      () => getDraftSnapshot()?.draft || null,
    ),
    [review, setReview] = useState(() => Boolean(getDraftSnapshot()?.review)),
    [identityConfirmed, setIdentityConfirmed] = useState(false),
    [giftConfirmed, setGiftConfirmed] = useState(
      () => getDraftSnapshot()?.friendshipStatus === "ELIGIBLE",
    ),
    [accepted, setAccepted] = useState(false),
    [friendshipStatus, setFriendshipStatus] = useState<string | null>(
      () => getDraftSnapshot()?.friendshipStatus || null,
    ),
    [bestBot, setBestBot] = useState<BotFriendshipDetail | null>(
      () => getDraftSnapshot()?.bestBot || null,
    ),
    [delivery, setDelivery] = useState<PublicGiftDelivery | null>(
      () => getDraftSnapshot()?.delivery || null,
    ),
    [key] = useState(() => crypto.randomUUID());

  // Auto-confirm checkboxes when customer is already a verified friend (>=48h)
  useEffect(() => {
    if (friendshipStatus === "ELIGIBLE") {
      setGiftConfirmed(true);
      setIdentityConfirmed(true);
    }
  }, [friendshipStatus]);

  useEffect(() => {
    try {
      sessionStorage.setItem(
        draftStorageKey,
        JSON.stringify({
          epic,
          linked,
          draft,
          review,
          friendshipStatus,
          bestBot,
          delivery,
        }),
      );
    } catch {}
  }, [
    draftStorageKey,
    epic,
    linked,
    draft,
    review,
    friendshipStatus,
    bestBot,
    delivery,
  ]);

  const gift =
    product.mode === "EPIC_GIFT" ||
    requirements.requireFriendRequest ||
    requirements.showGiftingWarning;
  const needsRegionConfirmation = cartLines
    ? cartLines.some((l) => l.type === "GAME")
    : type === "GAME";
  const text = (v?: string) =>
    v ? customerText(v, { hours: settings.friendshipWaitHours }) : "";
  const waitHours = giftWaitHours(settings);
  // Befriending one of our accounts applies to Fortnite gifts and games.
  const friendFlow =
    type === "FORTNITE_GIFT" ||
    type === "GAME" ||
    requirements.requireFriendRequest;
  const isGame = type === "GAME";
  // A shopper we know can't be served in time is stopped here; the server
  // checks again when the order is saved.
  const deliveryBlocked = friendFlow && delivery?.verdict === "TOO_LATE";
  // Before anything is typed: when the offer ends, and whether a brand-new
  // friend would still make it.
  const leavesAt = giftWindow?.bestCase.leavesAt
    ? Date.parse(giftWindow.bestCase.leavesAt)
    : NaN;
  const leaves = Number.isFinite(leavesAt)
    ? formatEat(leavesAt, settings.timezone)
    : null;
  const newFriendWhen = giftWindow?.newFriend.deliverableAt
    ? formatEat(Date.parse(giftWindow.newFriend.deliverableAt), settings.timezone)
    : null;
  const windowNote =
    friendFlow && giftWindow && leaves
      ? giftWindow.newFriend.verdict === "TOO_LATE"
        ? {
            tone: "warn",
            text: `${isGame ? `This price is a sale that ends on ${leaves}.` : `This item leaves the Item Shop on ${leaves}.`} Epic requires ${waitHours} hours of friendship before gifting, so only players who have already been friends with our account for ${waitHours}+ hours can order it now.`,
          }
        : {
            tone: "",
            text: `${isGame ? `This price is a sale that ends on ${leaves}.` : `This item leaves the Item Shop on ${leaves}.`} Add our account as soon as you can${newFriendWhen ? `: if you add it now, the earliest delivery is ${newFriendWhen}` : ""}.`,
          }
      : null;
  const deliveryTone =
    delivery?.verdict === "TOO_LATE"
      ? "blocked"
      : delivery?.verdict === "UNKNOWN"
        ? "warn"
        : "";
  async function create() {
    if (!draft) return;
    setBusy(true);
    setError("");
    try {
      const customer = {
        ...draft,
        expectedTotal: product.total,
        identityConfirmed:
          friendshipStatus === "ELIGIBLE" ? true : identityConfirmed,
        giftConfirmed: friendshipStatus === "ELIGIBLE" ? true : giftConfirmed,
        acceptedPolicy: needsRegionConfirmation ? accepted : true,
      };
      // fetchJson turns offline, timeout and non-JSON failures into friendly text.
      const { response, data } = await fetchJson<{
        error?: string;
        nextUrl: string;
      }>(cartLines ? "/api/requests" : "/api/orders", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify(
          cartLines ? { lines: cartLines, customer } : customer,
        ),
      });
      if (!response.ok) throw new Error(data.error || "Order could not be created");
      try {
        sessionStorage.removeItem(draftStorageKey);
      } catch {}
      if (cartLines) onRequestSaved?.();
      else cart.remove({ type, productId: product.id });
      router.push(data.nextUrl);
      toast.success("Order saved");
    } catch (e) {
      setError(e instanceof Error ? e.message : "Order could not be created");
    } finally {
      setBusy(false);
    }
  }
  return (
    <div className="checkout-form">
      <section className="purchase-notice">
        <span className="eyebrow">PLEASE READ</span>
        <h2>{settings.purchaseNoticeTitle}</h2>
        <p className="preserve-lines">{text(settings.purchaseNoticeBody)}</p>
      </section>
      {demo && (
        <p className="notice">Development checkout. Do not send real money.</p>
      )}
      {!review ? (
        <form
          className="form-stack"
          onSubmit={(e) => {
            e.preventDefault();
            setError("");
            try {
              const data = Object.fromEntries(new FormData(e.currentTarget));
              const values = checkoutSchema.parse({
                ...data,
                orderType: type,
                productId: product.id,
                epicUsername: epic,
                linkedIdentities: linked.filter((i) => i.username.trim()),
                telegramUsername: "",
                customerRegion: "ET",
                idempotencyKey: key,
                acceptedPolicy: false,
                identityConfirmed: false,
                giftConfirmed: false,
              });
              setDraft(values);
              setReview(true);
              setIdentityConfirmed(false);
              setGiftConfirmed(friendshipStatus === "ELIGIBLE");
              setAccepted(false);
            } catch (e) {
              setError(
                e instanceof ZodError
                  ? (e.issues[0]?.message ?? "Check your details")
                  : "Check your details",
              );
            }
          }}
        >
          <div className="step-heading">
            <span>01</span>
            <h2>Your gaming account</h2>
          </div>
          <GamingIdentityFields
            epic={epic}
            setEpic={setEpic}
            linked={linked}
            setLinked={setLinked}
            platforms={platforms}
            requirements={requirements}
            settings={settings}
            productType={type}
            activeBots={activeBots}
            productId={product.id}
            onFriendshipCheck={(status, bot, deliveryInfo) => {
              setFriendshipStatus(status);
              setBestBot(bot ?? null);
              setDelivery(deliveryInfo ?? null);
              // The name changed (or could not be checked): a "ready" answer
              // for the old name must not leave the confirmation ticked.
              if (status === null) setGiftConfirmed(false);
            }}
          />
          {windowNote && (
            <div
              className={`gift-delivery-notice ${windowNote.tone}`}
              role="status"
              data-testid="gift-window-note"
            >
              <span>{windowNote.text}</span>
            </div>
          )}
          <div className="form-grid">
            {settings.phoneField !== "DISABLED" && (
              <label>
                Phone {settings.phoneField === "OPTIONAL" ? "(optional)" : "*"}
                <input
                  name="phone"
                  type="tel"
                  defaultValue={draft?.phone ?? ""}
                  maxLength={30}
                  required={settings.phoneField === "REQUIRED"}
                />
              </label>
            )}
            {settings.emailField !== "DISABLED" && (
              <label>
                Email {settings.emailField === "OPTIONAL" ? "(optional)" : "*"}
                <input
                  name="email"
                  type="email"
                  defaultValue={draft?.email ?? ""}
                  required={settings.emailField === "REQUIRED"}
                />
              </label>
            )}
          </div>
          <div className="honeypot" aria-hidden="true">
            <label>
              Website
              <input name="website" tabIndex={-1} autoComplete="off" />
            </label>
          </div>
          {type !== "FORTNITE_GIFT" && product.instructions && (
            <p className="notice preserve-lines">{product.instructions}</p>
          )}
          {type !== "FORTNITE_GIFT" && (
            <p className="notice">
              {needsRegionConfirmation
                ? text(
                    settings.ethiopianAccountNoticeText ||
                      "This service is for Ethiopian Epic accounts. We confirm account eligibility manually. Your order and delivery conversation stay in your YeneLoot account.",
                  )
                : text(
                    settings.fortniteGiftingNoticeText ||
                      "Fortnite Item Shop gifts can be received on accounts of any region. We confirm friendship and gifting eligibility manually. Your order and delivery conversation stay in your YeneLoot account.",
                  )}
            </p>
          )}
          <div className="sticky-cta-bar">
            <Button
              type="submit"
              className="checkout-submit"
              disabled={deliveryBlocked}
            >
              Review gaming account <ArrowRight size={18} />
            </Button>
          </div>
        </form>
      ) : (
        <section className="panel form-stack">
          <div className="step-heading">
            <span>02</span>
            <h2>Confirm Your Gaming Account</h2>
          </div>
          {epic && (
            <div className="source-row">
              <span>Epic Games</span>
              <strong>{epic.trim()}</strong>
            </div>
          )}
          {draft?.linkedIdentities?.map((i) => (
            <div className="source-row" key={i.platformId}>
              <span>
                {i.customPlatformName ||
                  platforms.find((p) => p.id === i.platformId)?.name}
              </span>
              <strong>{i.username}</strong>
            </div>
          ))}
          <Button variant="outline" onClick={() => setReview(false)}>
            Edit account details
          </Button>
          <label className="checkbox-row">
            <input
              type="checkbox"
              checked={identityConfirmed}
              onChange={(e) => setIdentityConfirmed(e.target.checked)}
            />
            <span>{settings.identityConfirmationText}</span>
          </label>
          {friendFlow && (
            <section
              className="gift-requirements"
              aria-label="What Epic requires for gifting"
              data-testid="gift-requirements"
            >
              <h3>Before we can deliver</h3>
              <ul>
                <li>
                  Your Epic account is friends with ours and at least{" "}
                  {waitHours} hours have passed since the friendship started.
                </li>
                <li>
                  The display name above is exactly right. We can only gift to
                  that account.
                </li>
                {!isGame && (
                  <li>You don&apos;t already own this item.</li>
                )}
                <li>
                  Keep our account on your friends list until your gift
                  arrives. Removing it restarts the {waitHours}-hour wait.
                </li>
                {isGame && (
                  <li>
                    Accept the gift within 14 days of it being sent. Epic
                    returns gifts that aren&apos;t accepted in time, and
                    allows only one pending gift at a time, so accept one
                    before the next arrives.
                  </li>
                )}
              </ul>
            </section>
          )}
          {gift &&
            (friendshipStatus === "ELIGIBLE" ? (
              <div
                className={`gift-delivery-notice ${deliveryTone}`}
                role="status"
                data-testid="friendship-review-banner"
              >
                <strong>
                  🟢 Friends with {bestBot?.botUsername || "our account"}
                </strong>
                <span>
                  {delivery?.message ||
                    "You are eligible for delivery once your payment is verified."}
                </span>
              </div>
            ) : (
              <>
                {delivery?.message && deliveryTone && (
                  <div
                    className={`gift-delivery-notice ${deliveryTone}`}
                    role="status"
                    data-testid="friendship-review-banner"
                  >
                    <span>{delivery.message}</span>
                  </div>
                )}
                <label className="checkbox-row">
                  <input
                    type="checkbox"
                    checked={giftConfirmed}
                    onChange={(e) => setGiftConfirmed(e.target.checked)}
                  />
                  <span>{text(settings.giftConfirmationText)}</span>
                </label>
              </>
            ))}
          {needsRegionConfirmation && (
            <label className="checkbox-row">
              <input
                type="checkbox"
                checked={accepted}
                onChange={(e) => setAccepted(e.target.checked)}
              />
              <span>
                {text(
                  settings.ethiopianAccountConfirmationText ||
                    "I confirm the Epic account is Ethiopian and understand that payment and fulfillment are manually verified.",
                )}
              </span>
            </label>
          )}
          <div className="sticky-cta-bar">
            <Button
              className="checkout-submit"
              onClick={create}
              loading={busy}
              disabled={
                busy ||
                (!identityConfirmed && friendshipStatus !== "ELIGIBLE") ||
                (needsRegionConfirmation && !accepted) ||
                deliveryBlocked ||
                (gift && !giftConfirmed && friendshipStatus !== "ELIGIBLE")
              }
            >
              {busy ? "Saving your order…" : "Buy · " + etb(product.total)}
              <ArrowRight size={18} />
            </Button>
          </div>
        </section>
      )}
      {error && (
        <div role="alert" className="error-notice">
          {error}
        </div>
      )}
      <p className="privacy-note">
        <LockKeyhole size={14} />
        We never ask for gaming passwords or authentication codes.
      </p>
    </div>
  );
}
export function PaymentReferenceForm({
  orderId,
  methods,
}: {
  orderId: string;
  methods: PaymentMethod[];
}) {
  const [done, setDone] = useState(false),
    [busy, setBusy] = useState(false);
  return done ? (
    <p className="notice">
      <Check /> Payment reference submitted for manual review.
    </p>
  ) : (
    <form
      className="panel form-stack"
      onSubmit={async (e) => {
        e.preventDefault();
        setBusy(true);
        const data = new FormData(e.currentTarget);
        try {
          const { response, data: result } = await fetchJson<{
            error?: string;
          }>(`/api/orders/${orderId}/payment`, {
            method: "POST",
            headers: { "Content-Type": "application/json" },
            body: JSON.stringify({
              reference: data.get("reference"),
              paymentMethodId: data.get("paymentMethodId"),
            }),
          });
          if (!response.ok) throw new Error(result.error || "Submission failed");
          setDone(true);
          toast.success("Payment submitted for review");
        } catch (error) {
          toast.error(
            error instanceof Error ? error.message : "Submission failed",
          );
        } finally {
          setBusy(false);
        }
      }}
    >
      <h3>Already made a payment?</h3>
      <label>
        Payment method
        <select name="paymentMethodId" required>
          {methods.map((m) => (
            <option key={m.id} value={m.id}>
              {m.name}
            </option>
          ))}
        </select>
      </label>
      <label>
        Transaction reference
        <input
          name="reference"
          required
          minLength={3}
          maxLength={100}
          placeholder="Your payment transaction reference"
        />
      </label>
      <div className="sticky-cta-bar">
        <Button
          type="submit"
          className="checkout-submit"
          loading={busy}
          disabled={busy || methods.length === 0}
        >
          Submit for manual review
        </Button>
      </div>
    </form>
  );
}
