# YeneLoot: Supabase Pro + Railway Hobby

This repository supports a persistent Railway web service, Supabase Auth/Postgres/Storage/Realtime, and a small Railway cron service for payment retries and catalog updates. Existing unrelated Supabase projects must never be reused or modified.

## Exact deployment sequence

1. Create or select a **dedicated YeneLoot Supabase project** in the intended Pro organization. Do not reuse an unrelated app's database. Keep the site in maintenance mode until the final checks below pass.
2. Apply each file in `supabase/migrations` in filename order, once, including the hosted security hardening and service-only state RPC timeout migrations. For an existing deployment, apply only migrations not already applied. Back up first. The local migration test does not replace a hosted migration run.
3. From a trusted workstation with Node 24, run `npm ci`. Configure the project URL and server key in an ignored environment file, then run `npm run seed` once and `npm run admin:create`. The admin command requires `INITIAL_ADMIN_EMAIL` and a unique `INITIAL_ADMIN_PASSWORD` of at least 12 characters. Remove those two values immediately afterward. The production seed refuses an initialized store; it creates no demo orders, inventory, testimonials, or seller accounts and disables sample payment methods.
4. In Supabase Auth, enable email/password sign-in. Set Site URL to the final HTTPS app URL and allow `https://YOUR-DOMAIN/auth/callback`, the recovery callback `https://YOUR-DOMAIN/auth/callback?flow=recovery`, and `https://YOUR-DOMAIN/admin/setup` for staff invitations. Username-only accounts use a private generated login email and do not require SMTP. Configure a real SMTP sender before offering optional email confirmation/recovery or staff invitations. Configure Google credentials only if offering Google sign-in. Never disable RLS to resolve an auth error.
5. Create the Railway web service from this repository using `railway.json` and `Dockerfile`. Add the environment values below **before building**. Both `NEXT_PUBLIC_` values must be present at build time and runtime; changing them requires a rebuild. The container runs as a non-root user, listens on `0.0.0.0:$PORT`, and uses `/api/health` for readiness. No Railway persistent volume is needed: production uploads and records belong in Supabase. Do not set `DEMO_MODE=true`.
6. Run `npm run deploy:check` against the intended production environment. It validates required values without printing secrets. This is a format check, not a remote connectivity test. Deploy the web service, attach the domain, enable HTTPS, and set `APP_URL` to that exact HTTPS origin. Confirm `/api/health` returns HTTP 200. It returns 503 when the database cannot be reached.
7. Create a second Railway service from the same repository, with its config file path set to `/railway.worker.json`. It uses `Dockerfile.worker`, needs only `APP_URL` and the matching `PAYMENT_WORKER_SECRET`, and runs every five minutes. It exits after a bounded batch. Submitted references get an immediate verification attempt; the scheduled service handles retry jobs. Manual review does not require a bank API. Railway does not guarantee exact cron timing.
8. In admin, configure real payment receiving accounts, mark the intended methods enabled, add seller Epic accounts, review product requirements/wait times, configure contacts, set prices and policies, synchronize live catalogs, and approve saleable inventory. Keep HTTP verification disabled unless an authorized provider adapter is configured and tested. A submitted reference is never proof of payment. Confirm every manual approval against the actual receiving account.
9. On the hosted staging deployment, repeat the customer/admin workflow with clearly labelled test orders and **no real transfers**. Verify hosted signup/login, two-customer isolation, private image upload/download, staff roles, Realtime updates, worker invocation, delivery encryption/reveal, refund recording, and sign-out/sign-in history. Check Supabase Security/Performance Advisors and Railway logs. Confirm `order-private` is private, `store-assets` has only intended public assets, and the chat/notification tables are in the Realtime publication (migration 4 configures these).
10. Confirm backups and a restore procedure for both database and Storage objects. Keep a separate protected backup of `DELIVERY_ENCRYPTION_KEY` and `EPIC_CREDENTIAL_KEY`: replacing or losing the first makes existing codes unreadable, and losing the second means every Epic bot must be logged in again. Set billing/usage alerts, verify the final legal/contact content, then disable maintenance mode. Rebuild/redeploy future code edits; use admin for catalog/content/pricing/payment settings.

## Environment values

The same five-minute cron handles payment retries and refreshes the Fortnite feed when stale. Automatic catalog expansion is disabled by default. Set `CATALOG_AUTO_SYNC=true` only after deliberately resuming daily catalog sync. Each catalog page is committed with a durable cursor and lease; interrupted runs resume without discarding inventory or manual overrides. Each invocation processes at most ten batches with a three-minute loop budget (an in-flight request may take up to one further minute). A page retries up to three times before the job is marked failed in admin sync history. Admin full-sync requests process the first page immediately and leave remaining pages for the worker.

Google sign-in is hidden by default. After configuring and testing the Google provider and callback URLs in Supabase, enable **Google sign-in** under admin customer-account settings. Username/password login remains available without Google credentials.

> **WARNING: staging and production share one database.** Any test-only or sample payment method (for example a method pointing at a test account, a "demo" receiver, or a Verify.ET test setup) lives in the same `payment_methods` records customers see in production. **Disable every test-only payment method before launch** (and before any real customer can reach checkout), confirm in admin Settings > Payments that only real receiving accounts are enabled, and re-check after every staging session. Only a super admin can change a payment method's receiver or verification fields; every such change notifies all super admins.

Use a separate Railway staging environment first. Current staging and production web deployments share the dedicated YeneLoot Supabase project to avoid a second project's compute charge; staging is therefore unsuitable for destructive or payment tests once real customer data exists. Before ongoing staging tests, provision a separately costed test backend. Never point staging at either unrelated Supabase project. Temporarily disable maintenance mode for browser acceptance tests; open production only after those tests pass.

| Variable | Where | Required |
| --- | --- | --- |
| `APP_URL` | Web and worker | Final HTTPS origin |
| `NEXT_PUBLIC_SUPABASE_URL` | Web build and runtime | Project API URL |
| `NEXT_PUBLIC_SUPABASE_ANON_KEY` | Web build and runtime | Publishable key or legacy anon key; public by design |
| `SUPABASE_SERVICE_ROLE_KEY` | Web runtime / trusted setup commands | Server secret key; never `NEXT_PUBLIC_` |
| `SESSION_SECRET` | Web runtime | At least 32 random characters |
| `DELIVERY_ENCRYPTION_KEY` | Web runtime | Exactly 32 random bytes, base64 encoded |
| `EPIC_CREDENTIAL_KEY` | Web runtime (every web service sharing the database, including staging) | Exactly 32 random bytes, base64 (or 64 hex characters), different from `DELIVERY_ENCRYPTION_KEY`. Encrypts Epic bot device credentials; the web service refuses to start without it. Back it up separately: losing it means every bot must be logged in again. Optional `EPIC_CREDENTIAL_KEY_ID` (default `v1`) names it for rotation |
| `PAYMENT_WORKER_SECRET` | Web and worker | Same value; at least 32 random characters |
| `DEMO_MODE` | Web runtime | `false` |
| `EPIC_PROVIDER` | Web runtime | `egdata` for the supported third-party catalog, or the configured authorized adapter |
| `CATALOG_AUTO_SYNC` | Web runtime | `false` by default; `true` to resume daily automatic expansion |
| `FORTNITE_PROVIDER` | Web runtime | `live` |
| `PAYMENT_VERIFICATION_URL`, `PAYMENT_VERIFICATION_API_KEY` | Web runtime | Both only for an authorized HTTPS payment adapter; otherwise omit both |
| `FORTNITE_API_KEY` | Web runtime | Only if required by the Fortnite feed subscription |
| `EPIC_PROVIDER_URL`, `EPIC_PROVIDER_API_KEY` | Web runtime | Only for a custom catalog adapter |

`DATABASE_URL` is not required by this application's HTTPS Supabase client. Neither a Telegram bot nor Telegram redirects are required for the on-site order workflow. Never commit environment files or put bank/service/delivery secrets in build arguments or browser code.

## Operational limits

Catalog browsing uses an indexed metadata table and server-side pagination; listing requests do not load the full game catalog. Order/payment/admin mutations still commit optimistic snapshots through server-only database RPCs and read whole collections. Monitor transaction time, memory, API traffic and revision retries before increasing traffic. The local tests are correctness tests, not a load/capacity guarantee for the Hobby plan. Payment adapters and Epic friendship checks require real authorized integrations; the default friendship process remains a recorded manual verification. See [catalog architecture](catalog-architecture.md) for provider controls and price validation.

Official references checked: [Railway health checks](https://docs.railway.com/deployments/healthchecks), [Railway cron jobs](https://docs.railway.com/cron-jobs), [Supabase production checklist](https://supabase.com/docs/guides/deployment/going-into-prod), [Supabase grants and RLS](https://supabase.com/docs/guides/api/securing-your-api).
