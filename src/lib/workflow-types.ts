import type { Base, OrderType } from "./types";
export type CartLine = { type: OrderType; productId: string };
export type CartDisplayLine = CartLine & {
  title: string;
  image: string;
  estimate: number;
};
export type OrderApproval = Base & {
  orderId: string;
  status: "PENDING" | "APPROVED" | "DECLINED";
  approvedAt: string | null;
  expiresAt: string | null;
  adminId: string | null;
  note: string;
};
export type PurchaseRequest = Base & {
  requestNumber: string;
  idempotencyKey: string;
  accessTokenHash: string;
  totalEtbSnapshot: number;
};
export type PurchaseRequestItem = {
  id: string;
  requestId: string;
  orderId: string;
  position: number;
  createdAt: string;
};
export type CustomerGamingAccount = Base & {
  identityKey: string;
  epicDisplayName: string;
  region: string | null;
};
export type VerifiedFriendship = Base & {
  customerAccountId: string;
  sellerEpicAccountId: string;
  customerEpicUsernameSnapshot: string;
  sellerDisplayNameSnapshot: string;
  friendshipSince: string;
  verifiedAt: string;
  verifiedByAdminId: string;
  sourceOrderId: string;
  status: "ACTIVE" | "REVOKED";
  note: string;
};
export type FriendshipReuse = {
  id: string;
  orderId: string;
  relationshipId: string;
  adminId: string;
  createdAt: string;
};
export type WorkflowState = {
  orderApprovals: OrderApproval[];
  purchaseRequests: PurchaseRequest[];
  requestItems: PurchaseRequestItem[];
  customerAccounts: CustomerGamingAccount[];
  verifiedFriendships: VerifiedFriendship[];
  friendshipReuses: FriendshipReuse[];
};
export type WorkflowSettings = {
  approvalValidityHours: number;
  approvalPendingText: string;
  approvalApprovedText: string;
  cartIntroText: string;
};
