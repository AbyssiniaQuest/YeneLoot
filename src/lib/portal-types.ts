export type CustomerProfile = {
  id: string;
  authUserId: string;
  username: string;
  displayName: string;
  telegramUsername: string;
  phone: string;
  avatarUrl: string;
  googleConnected: boolean;
  usernamePending: boolean;
  sessionVersion: number;
  gamingAccounts: {
    platformId: string;
    username: string;
    customPlatformName?: string;
  }[];
  createdAt: string;
  updatedAt: string;
};
// Server-only mapping. Production passwords remain exclusively in Supabase Auth.
export type CustomerAuth = {
  id: string;
  customerId: string;
  loginEmail: string;
  recoveryEmail: string;
  passwordHash: string | null;
  createdAt: string;
};
export type ConversationStatus =
  | "LOCKED"
  | "OPEN"
  | "WAITING_FOR_CUSTOMER"
  | "WAITING_FOR_STAFF"
  | "DELIVERY_SENT"
  | "CLOSED";
export type OrderConversation = {
  id: string;
  orderId: string | null;
  customerId: string;
  topic: string;
  status: ConversationStatus;
  assignedStaffId: string | null;
  assignedAt: string | null;
  manualUnlockedAt: string | null;
  manualUnlockedBy: string | null;
  createdAt: string;
  updatedAt: string;
  closedAt: string | null;
};
export type ChatMessage = {
  id: string;
  conversationId: string;
  senderUserId: string;
  senderType: "CUSTOMER" | "ADMIN" | "SYSTEM";
  messageType: "TEXT" | "IMAGE" | "FILE" | "DELIVERY" | "SYSTEM";
  body: string;
  createdAt: string;
  editedAt: string | null;
  isSystemMessage: boolean;
  replyToMessageId: string | null;
  clientMessageId: string;
  redactedAt: string | null;
  redactedBy: string | null;
  redactionReason: string | null;
};
export type ChatAttachment = {
  id: string;
  messageId: string;
  conversationId: string;
  uploadedBy: string;
  storagePath: string;
  originalFilename: string;
  mimeType: string;
  sizeBytes: number;
  createdAt: string;
};
export type VerificationStatus =
  | "NOT_SUBMITTED"
  | "SUBMITTED"
  | "VERIFYING"
  | "AUTO_VERIFIED_AWAITING_ADMIN"
  | "VERIFIED"
  | "FAILED"
  | "AMOUNT_MISMATCH"
  | "RECEIVER_MISMATCH"
  | "DUPLICATE_REFERENCE"
  | "PROVIDER_UNAVAILABLE"
  | "MANUAL_REVIEW"
  | "REJECTED";
export type PaymentVerification = {
  id: string;
  orderId: string;
  orderIds: string[];
  customerId: string;
  groupKey: string;
  paymentMethodId: string;
  provider: string;
  adapter: "MANUAL" | "HTTP" | "VERIFY_ET";
  bank?: string;
  providerRequestId?: string | null;
  processingStatus?: string | null;
  transactionTimestamp?: string | null;
  senderName?: string | null;
  receiverName?: string | null;
  settlementMatched?: boolean | null;
  settlementAmbiguous?: boolean | null;
  settlementConfidence?: string | null;
  settlementReason?: string | null;
  confirmationHistory?: Record<string, string | number | boolean | null> | null;
  paymentStartedAt?: string;
  paymentExpiresAt?: string;
  autoVerifiedAt?: string | null;
  transactionReference: string;
  expectedAmountEtb: number;
  expectedReceiver: string;
  verifiedAmountEtb: number | null;
  currency: string | null;
  receiverIdentifierMasked: string | null;
  providerTransactionId: string | null;
  status: VerificationStatus;
  failureReason: string | null;
  rawProviderReferenceSafeJson: Record<
    string,
    string | number | boolean | null
  > | null;
  submittedAt: string;
  verifiedAt: string | null;
  reviewedBy: string | null;
  createdAt: string;
  updatedAt: string;
};
export type PaymentJob = {
  id: string;
  verificationId: string;
  status: "QUEUED" | "RUNNING" | "DONE";
  attempts: number;
  nextAttemptAt: string;
  leaseUntil: string | null;
  leaseToken: string | null;
  createdAt: string;
  updatedAt: string;
};
export type PaymentStatusHistory = {
  id: string;
  verificationId: string;
  status: VerificationStatus;
  actorId: string;
  method: "AUTOMATIC" | "MANUAL" | "CUSTOMER";
  reason: string;
  createdAt: string;
};
export type OrderDelivery = {
  id: string;
  orderId: string;
  conversationId: string;
  messageId: string;
  deliveredBy: string;
  title: string;
  deliveryType:
    | "GAME_CODE"
    | "DIGITAL_ITEM"
    | "FORTNITE_GIFT"
    | "VBUCKS_SERVICE"
    | "INSTRUCTIONS"
    | "OTHER";
  codeEncrypted: string | null;
  instructions: string;
  attachmentId: string | null;
  createdAt: string;
  acknowledgedAt: string | null;
};
export type OrderInternalNote = {
  id: string;
  orderId: string;
  createdBy: string;
  body: string;
  createdAt: string;
};
export type UserNotification = {
  id: string;
  userId: string;
  audience: "CUSTOMER" | "ADMIN";
  type: string;
  title: string;
  body: string;
  orderId: string | null;
  conversationId: string | null;
  readAt: string | null;
  createdAt: string;
};
export type ChatRead = {
  id: string;
  conversationId: string;
  userId: string;
  readAt: string;
  createdAt: string;
};
export type PortalState = {
  customerProfiles: CustomerProfile[];
  customerAuth: CustomerAuth[];
  conversations: OrderConversation[];
  chatMessages: ChatMessage[];
  chatAttachments: ChatAttachment[];
  internalNotes: OrderInternalNote[];
  paymentVerifications: PaymentVerification[];
  paymentJobs: PaymentJob[];
  paymentHistory: PaymentStatusHistory[];
  deliveries: OrderDelivery[];
  notifications: UserNotification[];
  chatReads: ChatRead[];
};
