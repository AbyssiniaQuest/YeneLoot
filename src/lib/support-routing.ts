import type { ContactMethod, Order, State } from "./types";

export function activeTelegramContacts(state: State): ContactMethod[] {
  return state.contactMethods
    .filter((contact) => contact.type === "TELEGRAM" && contact.isEnabled)
    .sort((a, b) => a.sortOrder - b.sortOrder || a.id.localeCompare(b.id));
}

// Count customer handoffs, not line items: a cart with several products uses
// one support account and consumes one turn in the rotation.
export function nextTelegramContact(state: State): ContactMethod | null {
  const contacts = activeTelegramContacts(state);
  if (!contacts.length) return null;
  const cartOrderIds = new Set(state.requestItems.map((item) => item.orderId));
  const standaloneCount = state.orders.filter(
    (order) => !cartOrderIds.has(order.id),
  ).length;
  return contacts[
    (state.purchaseRequests.length + standaloneCount) % contacts.length
  ];
}

export function assignedTelegramContact(
  state: State,
  order: Order,
): ContactMethod | null {
  if (order.supportTelegramUsernameSnapshot) {
    return {
      id: order.supportContactId ?? "assigned-support",
      type: "TELEGRAM",
      label: order.supportContactLabelSnapshot || "Telegram support",
      value: order.supportTelegramUsernameSnapshot,
      url: `https://t.me/${order.supportTelegramUsernameSnapshot.replace(/^@/, "")}`,
      icon: "send",
      isEnabled: true,
      isPrimary: false,
      sortOrder: 0,
      createdAt: order.createdAt,
      updatedAt: order.createdAt,
    };
  }
  return activeTelegramContacts(state)[0] ?? null;
}
