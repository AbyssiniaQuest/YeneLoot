import { describe, expect, it } from "vitest";
import { portalFixture } from "./portal.test";
import { buildDailySummary, localDay, sendDailySummary } from "../src/lib/daily-summary";

describe("daily summary", () => {
  it("reads the day and hour in the store's time zone", () => {
    const at = new Date("2026-10-05T05:30:00Z"); // 08:30 in Addis Ababa
    expect(localDay(at, "Africa/Addis_Ababa")).toEqual({ day: "2026-10-05", hour: 8 });
    expect(localDay(at, "UTC").hour).toBe(5);
  });

  it("is at most ten short lines and says what needs you", () => {
    const { s, o } = portalFixture();
    o.paymentStatus = "MANUAL_REVIEW";
    const lines = buildDailySummary(s, new Date(), s.staff[0].id);
    expect(lines.length).toBeLessThanOrEqual(10);
    expect(lines[0]).toMatch(/orders need you today/);
    expect(lines.some((l) => l.startsWith("Check payment: 1"))).toBe(true);
    expect(lines.some((l) => l.startsWith("Stuck over 48 hours"))).toBe(true);
  });

  it("says all clear when nothing is open", () => {
    const { s } = portalFixture();
    for (const o of s.orders) o.status = "CANCELLED";
    expect(buildDailySummary(s)).toEqual(["Nothing is waiting. All clear."]);
  });

  it("sends once a day, from 08:00, to each staff member who sees orders", () => {
    const { s } = portalFixture();
    s.settings.timezone = "UTC";
    expect(sendDailySummary(s, new Date("2026-10-05T06:59:00Z"))).toBe(0);
    const sent = sendDailySummary(s, new Date("2026-10-05T08:05:00Z"));
    expect(sent).toBeGreaterThan(0);
    expect(sendDailySummary(s, new Date("2026-10-05T12:00:00Z"))).toBe(0);
    const note = s.notifications.find((n) => n.type === "DAILY_SUMMARY")!;
    expect(note.title).toBe("Daily summary · 2026-10-05");
    expect(note.audience).toBe("ADMIN");
    expect(sendDailySummary(s, new Date("2026-10-06T08:05:00Z"))).toBe(sent);
  });
});
