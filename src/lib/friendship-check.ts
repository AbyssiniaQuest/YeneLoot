// What the checkout is allowed to know about a customer's Epic friendship.
// The server computes everything (including each bot's internal capacity) and
// reduces it to this shape before it reaches a browser, so no slot counts,
// quotas or Epic account ids ever leave the server.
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
  // True when this bot can start the delivery right away once the order is
  // paid. Only meaningful for ELIGIBLE; never a number.
  deliveryReady?: boolean;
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
