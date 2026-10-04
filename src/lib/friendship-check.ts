// What the checkout is allowed to know about a customer's Epic friendship.
// The server computes everything and reduces it to this shape before it reaches
// a browser. That includes each bot's gifting quota for today, so a friend of a
// bot with no free slot is never told "Ready"; Epic account ids never leave the
// server.
export type FriendshipVerdict =
  | "ELIGIBLE"
  | "WAITING_PERIOD"
  | "PENDING_REQUEST"
  | "NOT_FRIENDS"
  | "USER_NOT_FOUND"
  | "SERVICE_UNAVAILABLE";

export type PublicBotFriendship = {
  botId: string;
  botUsername: string;
  status: FriendshipVerdict;
  elapsedHours?: number;
  hoursRemaining?: number;
  requestDirection?: "INCOMING" | "OUTGOING";
  autoAccepted?: boolean;
  // True when this bot is a friend for 48h+ AND has a gifting slot free now.
  deliveryReady?: boolean;
  // Today's gifting quota for this bot (rolling 24h).
  effectiveSlots?: number;
  maxSlots?: number;
  isFull?: boolean;
  // Only set while the bot is full: when its next slot opens.
  nextRecoveryText?: string | null;
  nextResetFormatted?: string | null;
  nextSlotOpensIn?: string | null;
  message?: string;
};

export type PublicFriendshipCheck = {
  status: FriendshipVerdict;
  customerEpicUsername: string;
  customerDisplayName?: string;
  botUsername: string;
  elapsedHours?: number;
  hoursRemaining?: number;
  requestDirection?: "INCOMING" | "OUTGOING";
  autoAccepted?: boolean;
  deliveryReady?: boolean;
  message?: string;
  bots?: PublicBotFriendship[];
  bestBot?: PublicBotFriendship;
  // ISO time of this lookup, and whether it came from Epic itself.
  checkedAt?: string;
  live?: boolean;
  // Hours of friendship needed before gifting (Epic's rule, or a longer store setting).
  requiredHours?: number;
  // When the chosen item could reach this customer, if a product was supplied.
  delivery?: PublicGiftDelivery;
};

// When the customer's item can be delivered, reduced to what a browser may see:
// times and a sentence, never bot capacity or account ids.
export type PublicGiftDelivery = {
  verdict: "IMMEDIATE" | "SCHEDULED" | "TOO_LATE" | "UNKNOWN" | "NO_BOT";
  reason: "OK" | "ITEM_GONE" | "NO_BOT" | "TIME";
  deliverableAt: string | null;
  leavesAt: string | null;
  message: string;
};

// What the checkout page knows before the shopper has typed anything: whether
// the offer can be delivered to someone already eligible, and to a new friend.
export type PublicGiftWindow = {
  bestCase: PublicGiftDelivery;
  newFriend: PublicGiftDelivery;
};
