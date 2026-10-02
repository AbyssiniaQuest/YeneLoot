# Customer accounts, payment review and order conversations

YeneLoot now keeps the manual fulfillment workflow inside the store. Telegram remains an optional support link. This implementation is a single-store service workflow; it does not introduce third-party sellers or claim to automate Epic fulfillment.

## Customer journey

1. Browse and confirm gaming details without signing in.
2. Save the checkout, then sign in or create a YeneLoot account. The private checkout cookie claims the order for that account. Existing order ownership cannot be transferred.
3. View the exact total and configured payment receiver. A cart uses one payment record for its eligible child orders.
4. Transfer money outside YeneLoot and submit a transaction reference. A reference alone never marks an order paid.
5. After verified payment, use the private conversation for each item. Support conversations are available before payment.
6. Staff confirm availability and any Epic friendship requirements, send delivery information, and explicitly complete the order. Customers can acknowledge delivery and return to their history later.

The account username is separate from gaming usernames. Profile gaming accounts prefill later checkouts; confirmed order identities remain snapshots. Never collect gaming passwords, email passwords, 2FA codes or backup codes.

## Admin workflow

- **Customer inbox:** search by customer, product or order; filter unassigned, assigned to me, waiting for staff or unread. The first staff reply claims an unassigned conversation. Another assignee must be explicitly reassigned before replying.
- **Payment review:** inspect reference, expected receiver/amount, provider outcome and audit history. Check the real receiving account before approving. Rejection keeps the internal review note in the audit record and gives the customer a safe explanation.
- **Order workspace:** retain the existing availability, seller-account, friendship, processing and refund controls. Customer account orders use the new payment-review panel rather than the old verify-payment action.
- **Delivery:** use the conversation tools to send instructions and an optional encrypted code. Send reference images through the private image composer. Completion requires verified payment, recorded delivery and existing fulfillment checks.
- **Customer accounts:** search customers and open their order/chat history. Password hashes, private authentication mappings and delivery ciphertext are not sent to client components.
- **Settings → Customer accounts:** require signup email and choose whether closed conversations accept replies. **Settings → Payments:** configure receivers and manual/HTTP verification. **Settings → Communication:** optional external support contacts.
- Internal notes are separate from customer messages. Administrators can redact message content with a reason recorded in the audit trail; customers cannot edit or delete history.

## Deployment configuration

1. Back up the database and apply all Supabase migrations in filename order, including `202609220004_customer_portal.sql`. The new migration wraps the existing optimistic commit RPC and creates private account/chat/payment tables, RLS policies, unique indexes, history guards, a customer-safe order view and the private `order-private` bucket. Do not run a destructive demo seed over production.
2. Set `APP_URL` to the production HTTPS origin and configure Supabase URL, anon key and service-role key. Disable `DEMO_MODE` on public hosting. Service-role credentials are server-only.
3. Configure Supabase Google Auth and its OAuth client, the Supabase provider callback, and the application redirect allow-list containing `https://YOUR_DOMAIN/auth/callback`. Test a real Google login and email confirmation/recovery on the deployed origin. The server verifies users with `auth.getUser()`.
4. Set `SESSION_SECRET` and `DELIVERY_ENCRYPTION_KEY`. The delivery key must be 32 random bytes encoded as base64. Back it up securely with the database; losing or replacing it without a migration makes older codes unreadable. Codes use AES-256-GCM with independent nonces. Local development derives a separate key from its private local session secret.
5. Keep private storage private. Attachments are streamed by authenticated ownership-checked routes with `private, no-store`; do not configure a public bucket policy. Images are validated, pixel-limited, re-encoded as WebP with metadata removed, and limited to 5 MB.
6. Supabase Realtime publishes order messages; row-level security restricts subscribers. A four-second authenticated polling fallback keeps local development and disconnected clients usable. The CSP permits the configured Supabase service's HTTPS/WebSocket domain pattern.

Production passwords remain in Supabase Auth. Username-only registrations use an unpredictable internal alias and a server-only mapping; aliases are never displayed to customers. An optional real email enables recovery. Accounts without email cannot use email recovery. Local private development uses scrypt hashes and signed HttpOnly sessions and is not a public-production authentication replacement.

## Payment adapter contract

Manual review is the default and works without merchant API credentials. No direct Telebirr/CBE bank integration is claimed.

To use an authorized provider, set `PAYMENT_VERIFICATION_URL` to its trusted HTTPS adapter endpoint and `PAYMENT_VERIFICATION_API_KEY` to a server-held token. Select `HTTP` for that receiving method. The POST request sends `{ provider, transactionReference }`, a bearer token and an `Idempotency-Key` header. The adapter returns:

```json
{
  "reference": "FT123456",
  "transactionId": "provider-unique-id",
  "status": "SUCCESS",
  "amount": 13500,
  "currency": "ETB",
  "receiver": "configured-receiver-identifier",
  "occurredAt": "2026-09-22T10:00:00Z"
}
```

Allowed provider statuses are `SUCCESS`, `PENDING`, `FAILED`, `REVERSED`, `NOT_FOUND`. Automatic approval requires matching normalized reference, provider success, ETB currency, exact amount, configured receiver and an acceptable transaction time (within 24 hours before submission and no more than five minutes into the future). Mismatches go to review; raw provider payloads are not persisted.

Configure the reference namespace consistently for payment methods sharing the same transaction-ID system; the default `ET_TRANSFER` conservatively prevents reuse across methods. Unique indexes enforce both namespace/reference and namespace/provider-transaction-ID. Duplicate provider transactions cannot be manually approved again.

Set `PAYMENT_WORKER_SECRET` and have the hosting scheduler POST `/api/internal/payment-worker` with `Authorization: Bearer SECRET`, for example once per minute. The worker claims leased jobs, uses an eight-second provider timeout, retries outages with backoff up to three attempts and leaves manual review available. Configure a runtime duration that accommodates up to five provider attempts per worker call. A crashed worker's lease expires; an admin decision invalidates the active lease so a late provider response cannot overwrite it.

No transfer, refund, delivery, Epic friend lookup or gift is executed automatically. Screenshots are supporting evidence only, never automatic proof of payment.

## Verification and limits

- Unit/domain tests cover account ownership, staff permissions, chat gating, idempotency, grouped payment, duplicate references, amount/receiver/currency/time checks, completion prerequisites and encrypted codes.
- PostgreSQL migrations run in PGlite tests, including authenticated customer RLS, cross-account denial, safe order projections, private mapping denial and message/history protection.
- `scripts/test-portal-http.mjs` exercises the running local server from guest checkout through signup claim, manual payment approval, chat, delivery, acknowledgement, completion and sign-in persistence. It creates labelled local QA records and never sends money.
- `scripts/test-portal-attachments.mjs` verifies image re-encoding, private authenticated download, unauthenticated denial and rejection of forged sender fields.
- The production Google/merchant-provider paths require real configured services and a deployment acceptance test. Local successful tests are not evidence that external credentials or banking access are configured.
- The repository still uses its existing whole-store optimistic snapshot transaction boundary. This suits an initial small store, but it is not a claim of high-volume marketplace capacity. Before large traffic, move inbox/message/payment queries and writes to dedicated paginated database operations, load-test concurrency, and add operational alerting and retention procedures.
- In-app notifications are implemented. Outbound email, Telegram and push notifications are not enabled. Staff must monitor their inbox. Refunds remain manual and audited.
- History is preserved across sign-out and catalog changes. A legally required deletion/retention process needs a separately authorized administrative policy; ordinary UI operations do not erase customer history.

## Research behind the flow

The shared pattern is a persistent order page, an order-specific conversation, recorded delivery and support escalation. YeneLoot adapts that pattern for a single manual service team:

- [GameBoost buying guide](https://help-beta.gameboost.com/articles/6266540-how-easy-is-it-to-buy-on-gameboost): account order history and seller communication after purchase.
- [GameBoost refund and warranty policy](https://help.gameboost.com/articles/0203124-gameboost-refund-and-warranty-policy): order communication and evidence when resolving delivery issues.
- [Eldorado buying guide](https://support.eldorado.gg/en/articles/8408989-how-to-buy-boosting-services): order details, chat and receipt confirmation.
- [Eldorado dispute process](https://support.eldorado.gg/en/articles/8409016-what-is-the-process-of-order-dispute): support escalation with preserved conversation evidence.
- [Supabase server authentication](https://supabase.com/docs/guides/auth/server-side/creating-a-client) and [Postgres change subscriptions](https://supabase.com/docs/guides/realtime/subscribing-to-database-changes): verified server sessions and RLS-protected realtime updates.
