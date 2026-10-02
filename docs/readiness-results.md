# Readiness pass — 22 September 2026

## Verified locally

- 122 unit/integration tests across 14 files passed.
- 10 Playwright end-to-end scenarios passed against an isolated fixture database and server; the user's local store data was not reset.
- ESLint and TypeScript passed. Next.js 16.3.5 production build passed.
- All four SQL migrations executed in PGlite/PostgreSQL with test Supabase auth/storage schemas, including both existing-data upgrades and a completely empty database. RLS, role/owner isolation, immutable prices/deliveries, append-only history and transaction-reference uniqueness were exercised.
- Browser workflow: username/password signup, game purchase with Epic and PSN names, manual test-reference review, staff approval, two-way chat, generated private image, encrypted test code, customer acknowledgement, completion, relogin/history, and second-customer access denials.
- Fraud/security: fake/reused references, wrong amount/receiver, not-found transactions, provider outages/retries, manual rejection, unauthorized admin calls, CSRF, client price tampering, locked conversations and delivery guards. Provider outcomes are mocked safely; no real funds moved.
- Catalog search/editing, pricing/bands/overrides, Fortnite and V-Bucks checkout, mobile cart persistence/combined payment, seller management, saved-friendship reconfirmation/revocation, admin/customer responsive pages, refunds/analytics and notification/read-state logic.
- Live read-only feed probes: Fortnite API HTTP 200 with 372 entries dated 2026-09-22; EGData HTTP 200 with 8,833 total offers in its base-game search. These probes establish current feed availability, not full catalog freshness or fulfillment availability.
- Scan of 37 built client JavaScript chunks found none of the checked server-secret identifiers or private password/access-token fields. This supplements server-only boundaries and safe API-projection tests; it is not a complete penetration test.

## Corrected

- Full catalog sync now persists page cursors and processing leases, preserves manual overrides, resumes interrupted jobs, and bounds retries. The existing cron handles catalog/shop maintenance as well as payments.
- Notifications use Realtime when configured, with fallback polling; healthy realtime chat connections poll less frequently. Google sign-in is hidden until explicitly enabled by admin.

- Paid orders can now receive the availability approval required before delivery. Paid-unavailable orders still require refund handling.
- Customer-owned orders no longer display the obsolete payment-verification shortcut. Completion uses the explicit delivery confirmation flow.
- Admin instructions now reflect payment review followed by availability/friendship checks before fulfillment; empty Telegram support controls are hidden.
- Production initialization works after migration defaults, refuses existing stores, checks optimistic commit success, and publishes no demo inventory/history/proofs.
- Railway listener/startup validation, non-root Docker web/cron images, health endpoint, and five-minute payment retry worker configuration added.
- JSON and image request streams are bounded even without Content-Length. Public images receive the same color-space normalization correction as private uploads. Concurrent duplicate image sends clean up unused uploads without changing the original message.
- Supabase packages pinned to installed versions; no-op snapshot mutations avoid redundant production commits.
- Obsolete guest/Telegram browser tests replaced with current account/payment/chat/delivery scenarios. Test databases are unique per run, and generated reports are excluded from lint.

## Still requires the hosted environment

No dedicated YeneLoot Supabase project is configured. Existing unrelated projects were left unchanged. Remote migrations, hosted Auth/Realtime/Storage, SMTP/Google sign-in, Railway Docker execution/health/cron, domain/TLS, and an authorized bank verification adapter remain unverified. Docker is not installed locally. Automatic approval review blocked an additional local production-preview server launch with the reason “blocked by policy”; the production build passed, but that separate runtime smoke test was not completed.

The deployment preflight correctly fails the current local environment for missing production Supabase keys/session/delivery/worker secrets, enabled demo mode, and a non-HTTPS APP_URL. Real Epic friendship verification remains a manual staff check. These tests do not establish high-volume performance of the current snapshot repository.

Follow [the exact deployment sequence](production-deployment.md), then repeat the hosted smoke flow before disabling maintenance mode.
