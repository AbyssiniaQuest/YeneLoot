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
};
