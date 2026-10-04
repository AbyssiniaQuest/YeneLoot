# YeneLoot

Next.js gaming commerce store with customer accounts, payment review, private order chat and delivery, Epic catalog integration, a live Fortnite Item Shop, and a role-protected operations dashboard.

Production target: **Supabase Pro + Railway Hobby**. Follow the [production deployment guide](docs/production-deployment.md) and [customer portal architecture](docs/customer-portal.md).

## Run locally

Use Node.js 24 LTS (Node 22.13+ is supported). The private local preview uses Node's SQLite storage; no cloud credentials are needed.

```sh
npm ci
cp .env.example .env.local
npm run admin:create
npm run dev
```

Open `http://127.0.0.1:3000`. On Windows, copy the environment file with `Copy-Item .env.example .env.local`. A portable Node runtime is also present in this workspace at `.tools/node-v24.21.0-win-x64/node.exe`; it is deliberately excluded from Git.

Admin login: `/admin/login`. The local email and randomly generated password are in `.data/dev-admin.json`. That file also contains a private session secret: do not publish it. There is no shared or hard-coded production password. The demo mode accepts mutations only from loopback origins.

```sh
npm run sync:live
```

This imports the entire paginated Epic base-game feed and refreshes Fortnite. It can take several minutes. Catalog → Sync catalog performs the same operation; individual games can also be synchronized. Full catalog sync should run on a long-lived Node server or a worker with sufficient execution time.

The current workspace has already been synchronized. Initial test fixtures are used only to bootstrap local development; `EPIC_PROVIDER=mock` and `FORTNITE_PROVIDER=mock` explicitly select offline fixtures for tests. New production stores start in maintenance mode with payment methods disabled.

## Implemented flows

- Storefront: featured games, a paginated catalog, fuzzy title/alias search, genre/publisher/price/discount filters, game descriptions, screenshots, requirements, legal pages, contact channels, and approved proof images.
- Fortnite: current giftable offers, individual artwork, bundles, skins, emotes, pickaxes, gliders, wraps, Jam Tracks, vehicles, and instruments when present in the provider feed. A responsive grid adapts to desktop and mobile screens without a column toggle. Item Shop pricing defaults to **1 V-Buck = 1 ETB**. V-Bucks account-service packages have independent editable prices.
- Checkout: separate game, cosmetic gift, and V-Bucks service flows. Customers confirm their gaming identities, create or sign into a YeneLoot account, pay one total per cart, and coordinate delivery in private order conversations. Gaming passwords are never requested. Guest draft orders are claimed through private browser cookies during sign-in.
- Operations: manual payment review, seller assignment, friendship estimates and manual verification, delivery statuses, failure reasons, cancellation, partial/full refunds, audit history, analytics, and configurable content/settings.
- Admin editors: game descriptions, screenshots, minimum/recommended requirements, artwork, aliases, availability, manual prices, pricing rules, payment methods, communication channels, seller accounts, packages, exclusions, legal text, branding, and staff roles.

Editing game title/description/requirements/screenshots locks editorial content against automatic enrichment. Uncheck **Content Locked** to allow automatic refresh again. Source price synchronization preserves manual ETB prices; changed source prices create review alerts for those overrides.

## Architecture and files

| Location                      | Responsibility                                                         |
| ----------------------------- | ---------------------------------------------------------------------- |
| `src/app/(store)`             | Server-rendered public pages and guest checkout                        |
| `src/app/admin`               | Login/invite setup and protected admin routes                          |
| `src/app/api`                 | Strictly validated JSON endpoints; authorization and origin checks     |
| `src/components`              | Storefront, checkout, admin forms, Radix/shadcn-style UI primitives    |
| `src/lib/pricing.ts`          | Deterministic pricing and rule matching                                |
| `src/lib/orders.ts`           | Order snapshots and guarded state transitions                          |
| `src/lib/business.ts`         | Eligibility, search, communication handoff, analytics                  |
| `src/server/repository.ts`    | Local SQLite or Supabase transaction adapter                           |
| `src/server/providers.ts`     | Catalog/shop/payment provider contracts and sync                       |
| `src/server/egdata.ts`        | Paginated Epic catalog provider                                        |
| `src/server/game-content.ts`  | Epic descriptions/requirements and screenshot enrichment               |
| `src/server/fortnite-feed.ts` | Validated Fortnite offer mapping                                       |
| `supabase/migrations`         | PostgreSQL schema, indexes, RLS, transaction functions, storage bucket |
| `scripts`                     | Seed, first-admin creation, catalog synchronization                    |
| `tests`                       | Business, feed, PostgreSQL enforcement, and browser tests              |

Public pages render on the server. They do not expose staff, orders, tokens, or the complete catalog in a public JSON endpoint. Search returns paginated summaries. The current repository adapter assembles store state server-side and uses revision-checked transactions; it is appropriate for an initial store. Large order volumes should move reads and writes to entity-specific queries and run catalog jobs in a queue. The schema already has search/status/identifier indexes for that evolution.

## Database and Supabase setup

1. Create a Supabase project and apply all four SQL files in `supabase/migrations/` in filename order using the Supabase SQL editor or your migration runner.
2. Configure the Supabase environment variables below. Never prefix the service-role key with `NEXT_PUBLIC_`.
3. Run `npm run seed`. It refuses to overwrite an initialized database and starts the store in maintenance mode.
4. Set `INITIAL_ADMIN_EMAIL` and `INITIAL_ADMIN_PASSWORD` for `npm run admin:create`; use a unique password of at least 12 characters. Remove the password from your environment afterwards.
5. Sign in, configure actual payment accounts, contact channels, seller accounts and policies, synchronize the catalog, and disable maintenance mode when ready.
6. Set the Supabase Auth site URL to your site and allow its `/admin/setup` redirect for staff invitations. Configure your email delivery in Supabase. Only the Super Admin can invite or change staff access.

Existing catalog/order tables use JSONB documents with relational identifiers and indexes. Gaming identity platforms, order identities, seller Epic accounts, assignment history, account-specific friendships, product requirements and immutable order-requirement snapshots use normalized relational tables with explicit typed columns and foreign keys. The second migration backfills existing orders and seller IDs; it preserves their historical prices. The local SQLite adapter performs the equivalent transactional migration and removes these new collections from its legacy state document. Tables cover platforms, games, pricing rules, V-Bucks packages, shop items/exclusions, sellers, payment/contact methods, orders, refunds, proof/content, staff, audit logs, price changes, sync jobs, gift fulfillments, and order status history. `store_meta` holds settings and a transaction revision. `rate_limits` stores persistent counters.

RLS denies anonymous direct access. Authenticated read policies are scoped by active staff role. Browser clients have no direct mutation policy. Server endpoints check staff permissions, then use the service-role client. Snapshot triggers reject changes to historical order pricing; audit/status history is append-only. The private `store-assets` bucket has no anonymous upload policy; the media endpoint releases approved public assets or allows an authenticated admin preview. Uploads are decoded, resized and re-encoded as WebP, with size and pixel limits.

## Environment

| Variable                                        | Purpose                                                          |
| ----------------------------------------------- | ---------------------------------------------------------------- |
| `APP_URL`                                       | Exact public origin, used for mutation-origin checks             |
| `DEMO_MODE`                                     | `true` only for private local SQLite use; `false` for deployment |
| `NEXT_PUBLIC_SUPABASE_URL`                      | Supabase project URL                                             |
| `NEXT_PUBLIC_SUPABASE_ANON_KEY`                 | Supabase public anon key for staff authentication                |
| `SUPABASE_SERVICE_ROLE_KEY`                     | Server-only database/admin/storage key                           |
| `SESSION_SECRET`                                | At least 32 random bytes; signs guest receipt access tokens      |
| `EPIC_PROVIDER`                                 | `egdata` (default), `epic` (custom contract), or `mock`          |
| `CATALOG_AUTO_SYNC`                             | `false` by default; set `true` to enable daily automatic catalog expansion |
| `EPIC_PROVIDER_URL`                             | HTTPS catalog contract endpoint for `epic` mode                  |
| `EPIC_PROVIDER_API_KEY`                         | Optional bearer key for the custom endpoint                      |
| `FORTNITE_PROVIDER`                             | `live` (default) or `mock`                                       |
| `FORTNITE_API_KEY`                              | Optional provider key if required by your plan                   |
| `DATA_DIR`                                      | Optional local SQLite/uploads directory; used by isolated tests  |
| `DEV_ADMIN_EMAIL`, `DEV_ADMIN_PASSWORD`         | Optional private development overrides                           |
| `INITIAL_ADMIN_EMAIL`, `INITIAL_ADMIN_PASSWORD` | One-time production admin setup                                  |
| `PLAYWRIGHT_CHROME_PATH`                        | Optional installed Chromium/Chrome path for browser tests        |

`DATABASE_URL` and `TELEGRAM_BOT_TOKEN` are reserved integration settings. Customer communication uses private on-site conversations; configured contact links remain optional. No automatic transfers are sent. Delivery and worker variables are documented in the deployment guide.

## Pricing

Resolution order is manual game price → game rule → specialized platform/genre/publisher/discount rule → USD band → global rule. Higher priority wins within a tier; equal priority uses the rule ID for deterministic behavior. A global enabled rule without date restrictions must remain available.

Supported methods are percentage markup, multiplier, fixed ETB markup, fixed ETB price, and combined markup. Rounding is nearest/up/down in increments of 1, 5, 10, 50 or 100 ETB; minimum/maximum bounds apply after rounding. An explicit manual price remains exact. A free source price is never offered for sale, including a temporary 100% discount. Active sale windows determine the current source price.

For example, the initial 190 ETB/USD setting with 35% markup converts $8 to 2,050 ETB after rounding. This is an editable store configuration, not a live currency-rate service. The admin price tester shows the matching rule and every calculation step. Existing orders keep their original price snapshot after any setting changes.

## Providers and freshness

Epic catalog prices use the public [EGData offer-search API](https://docs.egdata.app/docs/offer-search), a third-party Epic catalog mirror. All pages are imported, not only featured offers. The current integration requests US/USD base-game offers; free, unsupported, hidden, future and unavailable listings are excluded from public sale. It does not promise every regional edition or DLC. Epic's public product content feed provides available descriptions and requirements, with screenshots from EGData; missing specifications link to the publisher listing rather than inventing hardware requirements. Content enrichment is cached for 24 hours and respects admin locks.

For an authorized alternative catalog feed, `EPIC_PROVIDER=epic` accepts paginated `{games: Game[], nextCursor?: string}` JSON. `nextCursor` is sent as the next request's `cursor`. The provider abstraction can be extended for more platforms without changing guest checkout.

The live [Fortnite-API](https://fortnite-api.com/) shop is refreshed by the scheduled worker (about every five minutes); shop visits and checkout read the saved copy and do not trigger a refresh. Each item's leave date (`outDate`) is saved with it. Gift orders are checked against it on the server when the order is created and when payment starts, and items that have left the shop (or can't be delivered in time) are blocked or flagged. Only explicitly giftable offers are sold. Failed refreshes retain saved inventory and show a visible stale-provider notice. Availability still requires confirmation before manual fulfillment. Shop exclusions are reapplied after each refresh. No automatic payment or refund claim is made by a provider response.

## Orders and daily operations

Customers save an individual order or a cart request, sign into their YeneLoot account, and submit a payment reference. Staff verify the actual receiving account using Payment review. Approval opens each private order conversation. Availability, account eligibility and required friendship checks must pass before delivery. Customer-owned orders cannot use the legacy payment shortcut. Send delivery information in the conversation, then explicitly confirm completion.

Checkout first captures and confirms the required Epic identity and optional linked usernames. The server then saves an immutable price and requirement snapshot. Manual seller assignment is the default; a suggested account is recorded, and optional AUTO_ASSIGN performs only the initial assignment. Customers see exactly one assigned username. They confirm a friend request after creation, tied to that specific assignment. Before assignment they can contact the owner to coordinate; delivery stays blocked until the required friendship has been manually verified. The default wait is 48 hours and can be configured; each order preserves its original duration. Passing time never verifies friendship automatically. Reassignment requires explicit confirmation and a reason, archives the old friendship record and resets the timer. Admin timing corrections require an explanatory note and retain the previous record. Processing/completion require verified payment and any required friendship verification.

Refunds require a verified payment, an amount within the remaining refundable total, and a reason. Completion requires the reference of the real manual transfer. Multiple and partial refunds are tracked separately. Financial analytics include verified payments and completed refunds; estimated profit is unavailable when source costs have not been recorded.

Role scopes: Super Admin manages staff and all operations; Admin manages store operations/settings; Catalog Manager handles catalog/pricing/Fortnite; Order Manager handles orders and refunds; Content Manager handles content/proof. All mutations are checked on the server. Disabling staff access takes effect on the next request.

## Verification

```sh
npm run lint
npm run typecheck
npm test
npm run test:e2e
npm run build
```

Business tests cover pricing, eligibility, fuzzy search, snapshots, role restrictions, fulfillment, refunds and analytics. Database tests run the actual migration in PGlite/PostgreSQL with mocked Supabase auth/storage schemas, checking RLS, snapshot protection, append-only history and rate limits. Browser tests run a separate fixture server/database and cover navigation, responsive layouts, search, catalog editing, account checkout, cart payment, private images and encrypted delivery, admin verification/completion and API rejection paths. They do not send payments, invite real staff or contact customers.

## Deployment and remaining owner setup

Deploy using the supplied Dockerfile and railway.json; npm start validates the production environment and binds to 0.0.0.0:$PORT. Follow docs/production-deployment.md for the separate cron worker, exact variables, Supabase setup and hosted smoke checks. Never deploy local SQLite data, environment files, or test credentials.

No live Supabase project, payment account, business contact, actual seller account, production email delivery or hosting credentials were provided. The current preview therefore remains local. Supabase authentication/storage integration and invitations need end-to-end verification against the real project before launch; local SQL policy tests do not substitute for that check. Configure real payment/contact/seller details, replace draft legal wording, review delivery and regional policies, import/approve the intended catalog, and upload consented/redacted proof before opening the store. Full sync execution limits and upstream provider rate limits should be matched to the chosen host.

## Epic identity and seller administration

- **Epic Accounts**: add accounts, copy exact usernames, edit status/priority/region, pause new orders, archive, and inspect workload/recent gift usage. Delete only unreferenced accounts after confirmation.
- **Settings → Purchase notices**: edit every requirements notice and confirmation. Text is rendered safely as plain text; supported placeholders are `{{hours}}`, `{{seller}}`, and `{{date}}` where applicable.
- **Settings → Identity platforms**: enable/disable optional platforms, rename labels, change sort order, or add a platform. Epic stays enabled; historical identity labels remain unchanged.
- **Settings → Product requirements**: scopes can target a product, fulfillment mode, or product type. A product override takes precedence. Existing orders retain their requirements.
- **Settings → Seller assignment**: choose MANUAL (default) or AUTO_ASSIGN, waiting duration and operational warning threshold. Suggestions rank eligible active accounts by workload, recent usage, then priority; no automated gifts are sent.
- **Order detail**: copy all identities, assign a seller, inspect the countdown, verify friendship/payment, process and complete from one page. Searches include linked usernames and seller username snapshots.

Telegram/WhatsApp links include the safe identity snapshots, exact assigned seller, friendship time, product and total. The customer must send the prepared message. There is no automatic bot delivery. Configure optional contact links in Communication settings; they do not replace the private order conversation.

The server-only `EpicSellerAccountProvider` interface allows a future authorized integration. The current provider is manual; it implements no browser login, password storage or cookie/token import. An authorized integration would need its own separately scoped encrypted credential-reference store and live provider verification.

All four selected improvements are implemented: availability approval, a multi-item request cart, the daily admin queue, and saved friendships with explicit reconfirmation. See the [manual workflow guide](docs/manual-workflow-options.md) for daily use. Migration 3 adds normalized request, membership, approval, customer account, saved friendship and reuse-history tables; SQLite upgrades automatically and PostgreSQL uses the supplied migration. Existing verified payments and manual friendship checks are preserved.

The cart supports 20 unique products for one recipient. Its parent request prepares one message; each child order retains its own price, payment, delivery and refunds. The cart stores product choices locally, never customer identities. Private receipts require HTTP-only access cookies.

Phone layouts include separate storefront/admin bottom navigation, labelled cards for tables, scrollable editing sheets, readable inputs and safe-area spacing. Fortnite starts at six columns on desktop and two on phones, with search, category filters and incremental display of the complete fetched inventory.
