import type { State } from "./types";
import { epicSettings } from "./epic-defaults";
export const portalKeys = [
  "customerProfiles",
  "customerAuth",
  "conversations",
  "chatMessages",
  "chatAttachments",
  "internalNotes",
  "paymentVerifications",
  "paymentJobs",
  "paymentHistory",
  "deliveries",
  "notifications",
  "chatReads",
] as const;
export function upgradePortalState(s: State): State {
  for (const key of portalKeys) s[key] ??= [];
  // Hosted stores created before newer purchase notices existed lack those
  // keys, which made every admin settings save fail validation.
  const settings = s.settings as unknown as Record<string, unknown>;
  for (const [key, value] of Object.entries(epicSettings))
    settings[key] ??= value;
  s.settings.customerEmailRequired ??= false;
  s.settings.customerGoogleEnabled ??= false;
  s.settings.chatAllowClosedReplies ??= false;
  s.settings.paymentWindowMinutes ??= 60;
  s.settings.paymentSubmissionLimit ??= 5;
  s.settings.autoApprovePaymentLimitEtb ??= 0;
  s.settings.priceDropReviewPercent ??= 60;
  // Replace only shipped legacy copy; preserve merchant-authored instructions.
  if (
    s.settings.manualInstructions ===
    "Place your order and continue to Telegram. Our team confirms availability, payment, and delivery manually. Never share a password or authentication code."
  )
    s.settings.manualInstructions =
      "Save your order to your YeneLoot account, follow the payment instructions, and submit your transaction reference. Once payment is verified, our team arranges delivery in your private order chat. Never share passwords or authentication codes.";
  if (
    s.settings.cartIntroText ===
    "One request, one conversation. Add the products you want, enter your gaming details once, and we will confirm availability before you pay."
  )
    s.settings.cartIntroText =
      "Enter your gaming details once and pay one total for your cart. Each item has its own delivery conversation in your YeneLoot account.";

  // Unpack persisted bot metadata from seller account notes
  for (const acc of s.sellerAccounts ?? []) {
    if (acc.notes) {
      try {
        const meta = JSON.parse(acc.notes);
        if (typeof meta === "object" && meta !== null) {
          acc.epicAccountId ??= meta.epicAccountId ?? acc.accountReference;
          acc.deviceId ??= meta.deviceId;
          acc.secret ??= meta.secret;
          acc.launcherAuth ??= meta.launcherAuth;
          acc.vbucksBalance ??= meta.vbucksBalance;
          acc.vbucksSyncedAt ??= meta.vbucksSyncedAt;
          acc.availableSlots ??= meta.availableSlots;
          acc.usedSlots ??= meta.usedSlots;
          acc.giftingSyncedAt ??= meta.giftingSyncedAt;
          acc.nextRecoveryText ??= meta.nextRecoveryText;
          acc.friendsCount ??= meta.friendsCount;
          acc.activeGifts ??= meta.activeGifts;
          if (meta.isHidden !== undefined) acc.isHidden ??= meta.isHidden;
          // `notes` is the only persisted home for these flags in hosted mode.
          if (meta.isDeleted === true) acc.isDeleted = true;
        }
      } catch {}
    }
  }

  return s;
}
