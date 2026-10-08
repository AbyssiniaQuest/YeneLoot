import "server-only";
import type { Order, State } from "@/lib/types";
import type { CustomerProfile, PaymentVerification } from "@/lib/portal-types";

/**
 * Telegram alert for the store admin when a customer submits a payment
 * reference. Everything here is best effort: no function in this file throws,
 * and a missing configuration, a Telegram error or a timeout can never change
 * what the customer sees. Plain `fetch` against the Bot API, no packages.
 *
 * Configuration (Railway): TELEGRAM_BOT_TOKEN, TELEGRAM_ADMIN_CHAT_ID and
 * APP_URL. The values are read when an alert is sent and are never logged.
 */
export type PaymentAlertPayload = {
  orderNumber: string;
  orderId: string;
  productTitle: string;
  amountEtb: number;
  paymentMethodName: string;
  transactionReference: string;
  customerName?: string;
  customerEmail?: string;
  telegramUsername?: string;
  phoneNumber?: string;
  epicUsername?: string;
};

export const TELEGRAM_TIMEOUT_MS = 5000;
const TELEGRAM_LIMIT = 4096;
let warnedUnconfigured = false;

const clip = (value: string, max: number) =>
  value.length > max ? `${value.slice(0, max - 1)}…` : value;
const escapeHtml = (value: string) =>
  value.replace(/&/g, "&amp;").replace(/</g, "&lt;").replace(/>/g, "&gt;");
const field = (value: string | undefined, max = 200) =>
  escapeHtml(clip((value ?? "").replace(/\s+/g, " ").trim(), max));

/** The admin page of the order, or "" when APP_URL is missing or not http(s). */
function adminOrderUrl(orderId: string, appUrl: string | undefined) {
  try {
    const url = new URL(`/admin/orders/${encodeURIComponent(orderId)}`, appUrl);
    return url.protocol === "https:" || url.protocol === "http:"
      ? url.toString()
      : "";
  } catch {
    return "";
  }
}

/** The message text (Telegram HTML). Every value is escaped and length-capped. */
export function formatPaymentAlert(
  payload: PaymentAlertPayload,
  appUrl = process.env.APP_URL,
) {
  const username = (payload.telegramUsername ?? "").trim().replace(/^@+/, "");
  const lines = [
    "💰 <b>Payment reference submitted</b>",
    "",
    `<b>Order:</b> ${field(payload.orderNumber)}`,
    `<b>Product:</b> ${field(payload.productTitle, 300)}`,
    `<b>Amount:</b> ${field(`${Math.round(payload.amountEtb).toLocaleString("en-US")} ETB`)}`,
    `<b>Method:</b> ${field(payload.paymentMethodName)}`,
    `<b>Reference:</b> <code>${field(payload.transactionReference, 100)}</code>`,
  ];
  const customer = [
    payload.customerName && `<b>Customer:</b> ${field(payload.customerName)}`,
    payload.customerEmail && `<b>Email:</b> ${field(payload.customerEmail)}`,
    username && `<b>Telegram:</b> @${field(username)}`,
    payload.phoneNumber && `<b>Phone:</b> ${field(payload.phoneNumber, 50)}`,
    payload.epicUsername && `<b>Epic username:</b> ${field(payload.epicUsername)}`,
  ].filter((line): line is string => Boolean(line));
  if (customer.length) lines.push("", ...customer);
  const link = adminOrderUrl(payload.orderId, appUrl);
  if (link) lines.push("", `<a href="${escapeHtml(link)}">Open order in admin</a>`);
  return lines.join("\n").slice(0, TELEGRAM_LIMIT);
}

/**
 * Sends the alert. Resolves in every case: with no configuration it does
 * nothing, and a network error, a non-2xx answer or the timeout is logged
 * (status and Telegram's short description only) and swallowed.
 */
export async function sendTelegramPaymentAlert(
  payload: PaymentAlertPayload,
): Promise<void> {
  try {
    const token = process.env.TELEGRAM_BOT_TOKEN?.trim(),
      chatId = process.env.TELEGRAM_ADMIN_CHAT_ID?.trim();
    if (!token || !chatId) {
      if (!warnedUnconfigured) {
        warnedUnconfigured = true;
        console.warn(
          "Telegram payment alerts are off: TELEGRAM_BOT_TOKEN or TELEGRAM_ADMIN_CHAT_ID is not set",
        );
      }
      return;
    }
    const response = await fetch(
      `https://api.telegram.org/bot${token}/sendMessage`,
      {
        method: "POST",
        headers: { "content-type": "application/json" },
        body: JSON.stringify({
          chat_id: chatId,
          text: formatPaymentAlert(payload),
          parse_mode: "HTML",
          link_preview_options: { is_disabled: true },
        }),
        signal: AbortSignal.timeout(TELEGRAM_TIMEOUT_MS),
      },
    );
    if (!response.ok) {
      const body = (await response.json().catch(() => null)) as {
        description?: unknown;
      } | null;
      console.error("Telegram payment alert was rejected", {
        status: response.status,
        description:
          typeof body?.description === "string"
            ? clip(body.description, 200)
            : undefined,
      });
    } else {
      console.log(
        `[Telegram Alert] Successfully sent alert for order ${payload.orderNumber}`,
      );
    }
  } catch (error) {
    // Only the error name: the request address contains the bot token.
    console.error("Telegram payment alert failed", {
      reason: error instanceof Error ? error.name : "unknown",
    });
  }
}

/**
 * Starts the alert without making the caller wait for it.
 * Runs in the background and never throws.
 */
export function queueTelegramPaymentAlert(payload: PaymentAlertPayload): void {
  void sendTelegramPaymentAlert(payload).catch((error) => {
    console.error("Telegram payment alert background error", error);
  });
}

/**
 * Builds the alert from a payment that was just recorded. Meant to be called
 * inside the state update, so it must never throw (a throw there would undo
 * the customer's submission): any problem returns undefined and no alert is
 * sent.
 */
export function paymentAlertPayload(
  s: Pick<State, "orders" | "paymentMethods">,
  verification: PaymentVerification,
  profile: Pick<
    CustomerProfile,
    "displayName" | "username" | "telegramUsername" | "phone"
  >,
): PaymentAlertPayload | undefined {
  try {
    const orders = verification.orderIds
      .map((id) => s.orders.find((o) => o.id === id))
      .filter((o): o is Order => Boolean(o));
    const first =
      orders.find((o) => o.id === verification.orderId) ?? orders[0];
    if (!first) return undefined;
    const method = s.paymentMethods.find(
      (m) => m.id === verification.paymentMethodId,
    );
    const titles = orders.map((o) => o.productTitleSnapshot);
    return {
      orderNumber: orders.map((o) => o.orderNumber).join(", "),
      orderId: first.id,
      productTitle:
        titles.length > 1
          ? `${titles.join(", ")} (${titles.length} items)`
          : titles[0],
      amountEtb: verification.expectedAmountEtb,
      paymentMethodName:
        method?.name || first.paymentSession?.methodName || "Unknown",
      transactionReference: verification.transactionReference,
      customerName: profile.displayName || profile.username || undefined,
      customerEmail: orders.find((o) => o.email)?.email || undefined,
      telegramUsername:
        first.telegramUsername || profile.telegramUsername || undefined,
      phoneNumber: first.phone || profile.phone || undefined,
      epicUsername: first.epicUsername || undefined,
    };
  } catch {
    return undefined;
  }
}
