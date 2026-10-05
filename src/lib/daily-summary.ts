import type { State } from "./types";
import { orderStage } from "./order-stage";
import { unreadCount } from "./portal-workflow";
import { hasPermission } from "./permissions";

const HOUR = 3_600_000;

/** The calendar day and hour in the store's own time zone. */
export function localDay(now: Date, timeZone: string): { day: string; hour: number } {
  try {
    const parts = new Intl.DateTimeFormat("en-CA", {
      timeZone,
      year: "numeric",
      month: "2-digit",
      day: "2-digit",
      hour: "2-digit",
      hourCycle: "h23",
    }).formatToParts(now);
    const get = (t: string) => parts.find((p) => p.type === t)?.value ?? "";
    return {
      day: `${get("year")}-${get("month")}-${get("day")}`,
      hour: Number(get("hour")) || 0,
    };
  } catch {
    return { day: now.toISOString().slice(0, 10), hour: now.getUTCHours() };
  }
}

function ageLabel(ms: number): string {
  const hours = Math.max(0, Math.floor(ms / HOUR));
  return hours >= 48 ? `${Math.floor(hours / 24)} days` : `${hours} h`;
}

/**
 * At most ten short lines: what is waiting, what is unpaid, what is stuck.
 * Counts use the same stage rule as the Orders page and the menu badges.
 */
export function buildDailySummary(
  s: State,
  now = new Date(),
  adminId?: string,
): string[] {
  const open = s.orders
    .map((o) => ({ o, stage: orderStage(s, o, now) }))
    .filter((x) => x.stage !== "done");
  const count = (stage: string) => open.filter((x) => x.stage === stage).length;
  const oldest = (stage: string) => {
    const times = open
      .filter((x) => x.stage === stage)
      .map((x) => Date.parse(x.o.createdAt));
    return times.length ? now.getTime() - Math.min(...times) : 0;
  };
  const unpaid = open.filter((x) => x.o.paymentStatus === "NOT_SUBMITTED");
  const stuck = open.filter(
    (x) => now.getTime() - Date.parse(x.o.createdAt) > 48 * HOUR,
  );
  const stuckOldest = stuck.sort((a, b) =>
    a.o.createdAt.localeCompare(b.o.createdAt),
  )[0];
  if (!open.length) return ["Nothing is waiting. All clear."];
  const lines = [
    `${count("payment") + count("ready") + count("problem") + count("review")} orders need you today.`,
    `Check payment: ${count("payment")}${count("payment") ? ` (oldest ${ageLabel(oldest("payment"))})` : ""}`,
    `Ready to deliver: ${count("ready")}${count("ready") ? ` (oldest ${ageLabel(oldest("ready"))})` : ""}`,
    `Problems: ${count("problem")}`,
    `Needs review or an Epic account: ${count("review")}`,
    `Waiting on customers: ${count("waiting")}`,
    `Unpaid (no payment sent yet): ${unpaid.length}`,
    stuckOldest
      ? `Stuck over 48 hours: ${stuck.length} (oldest ${stuckOldest.o.orderNumber}, ${ageLabel(now.getTime() - Date.parse(stuckOldest.o.createdAt))})`
      : "Stuck over 48 hours: 0",
  ];
  if (adminId)
    lines.push(
      `Chats with unread messages: ${s.conversations.filter((c) => unreadCount(s, c, adminId) > 0).length}`,
    );
  return lines.slice(0, 10);
}

/** Staff who should receive the summary (can see orders). */
export function summaryRecipients(s: State) {
  return s.staff.filter((x) => x.isActive && hasPermission(x.role, "orders"));
}

export const SUMMARY_HOUR = 8;
export const SUMMARY_TYPE = "DAILY_SUMMARY";

/**
 * Sends today's summary once per staff member per day, from 08:00 store time.
 * Safe to call on every worker tick: it does nothing before 08:00 or when
 * today's summary already exists. Returns how many notifications were added.
 */
export function sendDailySummary(s: State, now = new Date()): number {
  const { day, hour } = localDay(now, s.settings.timezone || "Africa/Addis_Ababa");
  if (hour < SUMMARY_HOUR) return 0;
  const title = `Daily summary · ${day}`;
  let added = 0;
  for (const person of summaryRecipients(s)) {
    if (
      s.notifications.some(
        (n) => n.userId === person.id && n.type === SUMMARY_TYPE && n.title === title,
      )
    )
      continue;
    s.notifications.push({
      id: crypto.randomUUID(),
      userId: person.id,
      audience: "ADMIN",
      type: SUMMARY_TYPE,
      title,
      body: buildDailySummary(s, now, person.id).join("\n"),
      orderId: null,
      conversationId: null,
      readAt: null,
      createdAt: now.toISOString(),
    });
    added++;
  }
  return added;
}
