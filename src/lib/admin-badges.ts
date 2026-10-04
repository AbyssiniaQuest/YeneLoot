import type { State } from "./types";
import { orderQueue } from "./manual-workflow";
import { unreadCount } from "./portal-workflow";

export type AdminBadges = { chats: number; payments: number; orders: number };

/**
 * The numbers shown beside menu items. They use the same rules as the pages
 * they link to, so the badge and the page can never disagree.
 */
export function adminBadges(s: State, adminId: string): AdminBadges {
  const now = new Date();
  return {
    chats: s.conversations.filter((c) => unreadCount(s, c, adminId) > 0).length,
    payments: s.paymentVerifications.filter(
      (v) => !["VERIFIED", "REJECTED"].includes(v.status),
    ).length,
    orders: s.orders.filter((o) => orderQueue(s, o, now)).length,
  };
}
