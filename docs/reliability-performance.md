# Reliability and performance pass — 24 September 2026

Scope: staging only. Existing order, payment, chat, customer, seller and pricing records are preserved. The 3,031-game import remains capped; automatic catalog expansion remains disabled.

## Causes and fixes

- Product rendering awaited upstream price and content requests, then reread the game. A cold product response took 41.96 seconds. Pages now render cached records; bounded provider updates run after the response. Checkout still verifies normal game prices live.
- Link prefetch could start background product updates for games the customer had not opened. Automatic link prefetch is disabled and prefetch requests cannot start provider updates.
- A single game price/content change sent the whole game collection to the database. Hosted probes reproduced `57014` statement timeouts. `commit_store_delta` now writes only changed/deleted game IDs, under the existing revision lock and transaction. Price/content updates read only their target games.
- Operational screens and session lookups loaded the entire catalog. The new operational reader excludes unrelated games (about 446 KB vs roughly 11 MB). Customer/staff identity lookups use indexed records. Admin catalog pages query 20 records, with an indexed title filter.
- Public metadata/catalog/detail/shop reads coalesce concurrent requests, use short bounded caches, retry once, and retain last-known-good public results briefly on a transient database failure. Mutations invalidate the cache. Private authorization and order commits never use stale public-cache fallbacks.
- Fortnite sent every shop item to the browser. It now returns 24 items per page; search and category filters query Supabase. Initial HTML fell from about 374 KB to 122 KB. Catalog HTML fell from 206 KB to 93 KB after removing the enormous publisher option list.
- Missing, malformed and failed image sources render a safe placeholder. Responsive optimized images remain lazy below the fold. Hosted mobile/desktop checks observed no failed image requests.
- Payment polling stops for paid/closed orders. Chat/notification requests cannot overlap; healthy realtime chat uses a one-minute reconciliation interval instead of eight seconds. Hidden tabs do not poll.

## Fortnite daily snapshot

Only the scheduled worker or explicit admin refresh contacts the Fortnite provider. Page views, cart checkout and order approval do not refresh the shop. The refresh becomes eligible at 00:01 UTC / 03:01 Addis Ababa; the existing five-minute worker normally picks it up around 00:05 UTC / 03:05 local. The repaired worker deployment/configuration was preserved.

A database lease prevents duplicate refreshes across processes. Upstream shop date must cover the current UTC day. A content hash identifies the snapshot; an identical snapshot does not rewrite items. Items, V-Bucks prices and images are saved atomically. Orders record the snapshot ID alongside their existing immutable price snapshots. V-Bucks-to-ETB pricing is unchanged.

Failure retains all saved items, exposes a cached-inventory notice, and retries with capped exponential backoff, at most six scheduled attempts per UTC day. Admin manual refresh bypasses the daily/backoff gate but respects the active lease. The following day's reset allows another bounded attempt sequence.

## Verification

- Supabase migrations applied only to the dedicated YeneLoot project.
- 139 unit/database tests, including lease/backoff/snapshot retention, incremental writes, cached-read retry and normal game-price TTL tests.
- Production build, TypeScript and lint pass.
- Hosted tests: 24-item pagination, search, mobile/desktop layouts, successful manual shop refresh, and no additional provider refresh after repeated visits and two scheduled worker calls.
- Hosted normal-game checkout reached fulfillment-policy validation after live source-price verification; no test order/payment was created by that probe.
- Railway web and cron worker healthy. No database timeout/error messages in the reviewed post-fix Supabase window; no application errors in the reviewed corrected web deployment logs.

Local QA artifacts are in ignored `.data/reliability-*` files. Staging still contains pre-existing QA branding/orders/payment fixtures and is not a production launch. Measurements are from this test connection, not a claim about every Ethiopian mobile network. The next natural overnight reset has not yet elapsed; its trigger, lease and failure behavior were tested directly.

## Measured response times

Times below measure the complete HTML/API response on the same test connection (cold/warm pairs, not a mobile-network guarantee).

| Route | Before | After |
|---|---:|---:|
| Homepage | 1.87 / 1.64 s | 1.91 / 0.28 s |
| Catalog | 1.34 / 1.39 s | 1.27 / 0.28 s |
| Product | 41.96 / 2.75 s | 1.49 / 0.46 s |
| Fortnite | 7.06 / 0.52 s | 0.61 / 0.28 s |
| Search API | 0.63 / 0.79 s | 0.42 / 0.45 s |

An EXPLAIN ANALYZE of the indexed prefix-search predicate used the catalog_search bitmap index, with 0.255 ms execution time. This isolates index lookup; full API time includes metadata, pricing and network latency.

Automatic link prefetch was subsequently disabled throughout the storefront/admin to avoid speculative account/cart/checkout reads. A rapid-navigation trace had recorded 23 canceled prefetch requests and zero page failures. React's stream-close messages coincided with these canceled requests; they were not suppressed. Pagination also locks immediately while loading, preserves existing items on a failed page, and requires retrying that page before proceeding.


Final staging deployment: `8df7ef21-a4fe-4099-8efc-04eff5c9a19b` (SUCCESS). The repeated navigation trace recorded zero aborted requests, zero failures and zero browser exceptions after disabling speculative prefetch. Hosted fault injection confirmed that a failed next-page request retains 48 visible items, prevents skipping the failed page, and loads 72 items after explicit retry. Repeated browsing left the refresh-attempt counter unchanged at three (the three explicit admin QA refreshes). All 3,031 games and 15 pre-existing orders were retained.
