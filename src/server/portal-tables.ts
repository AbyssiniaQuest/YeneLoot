export const portalTables = {
  customerProfiles: "customer_profiles",
  customerAuth: "customer_auth_mappings",
  conversations: "order_conversations",
  chatMessages: "chat_messages",
  chatAttachments: "chat_attachments",
  internalNotes: "order_internal_notes",
  paymentVerifications: "payment_verifications",
  paymentJobs: "payment_verification_jobs",
  paymentHistory: "payment_status_history",
  deliveries: "order_deliveries",
  notifications: "user_notifications",
  chatReads: "chat_read_cursors",
} as const;
