# Catalog providers and indexed browsing

The catalog keeps the existing game and order IDs. `platforms` now configures each catalog provider: name, group, adapter, enabled state, display order, price TTL and detail TTL. Epic is the first live adapter. Steam, PlayStation, Xbox and Gift Cards are disabled merchant-managed templates, not claimed live integrations.

## Reads

- `catalog_index` contains lightweight metadata, a GIN full-text search vector and indexed trigram title fallbacks. A database trigger updates it when a game changes. Indexes support provider, visibility, genre, publisher, title, release date and featured queries.
- `query_catalog` filters and prices in PostgreSQL, then returns twelve records with a stable ID tie-breaker. It excludes disabled providers. Descriptions, screenshots, system requirements and fulfillment instructions are excluded from listing results.
- SQL pricing follows `pricing.ts`: manual overrides, rule specificity and priority, validity dates, sale boundaries, rounding and price clamps. Database tests compare both implementations. Keep these tests in place when changing pricing rules.
- `read_storefront_state` reads presentation settings and configuration without the game catalog or customer records. Home, navigation, search and game listing pages use this path. The public search response contains only card identifiers, artwork URL and prices.
- Detail pages load one stored game. They never fetch descriptions, media or requirements from Epic. The Railway worker fills missing source content in batches of three. Images remain responsive and lazy except the featured hero. No browser request accesses an external catalog feed.
- The existing transactional repository continues to serve order, payment, chat and administrative mutations. This refactor does not replace those transaction semantics.

## Provider controls

Admin → Game catalog → Catalog providers controls visibility, grouping and TTLs. Disabling a provider retains its inventory and immutable order snapshots, hides public listings and detail pages, and cancels queued/running sync leases. Workers check provider eligibility before fetching and again before applying a batch. Re-enabling restores visibility without importing again.

Provider jobs carry a provider ID. Adapter selection occurs on the server. Future integrations implement `CatalogProvider` and register their factory; optional detail enrichment is registered in `catalog-details.ts`. Credentials stay in Railway environment variables. A manual provider cannot sync an external catalog and must have an explicit merchant selling price before checkout.

Scheduled catalog jobs read descending source modification timestamps and stop at the last successful checkpoint (with a one-hour overlap). They fetch only changed pages and look up only those games before writing changed records. Admin full sync remains an explicit recovery action. `CATALOG_AUTO_SYNC` controls whether the daily incremental job is queued. Fortnite shop refresh is a separate existing service and is unchanged by the game catalog refactor.

## Prices and checkout

Listings use persisted source-price metadata. Opening a detail page schedules an expired single-product price refresh using that provider's TTL (default 900 seconds) after the response. Content never refreshes on customer requests. Upstream outages retain browsing metadata. Cached listing prices are not a checkout guarantee.

Every new source-priced game order checks the live adapter server-side, regardless of the cache TTL. An upstream failure or unavailable product prevents order creation. Changed totals are persisted and require the customer to refresh and review. Checkout submits its displayed total; the order transaction rejects a mismatch and rechecks provider availability. Verification expires after two minutes. Idempotent retries return their existing order instead of depending on a new source lookup. Manual price overrides remain intact, and changed source prices still create admin review alerts.

## Database access

The index and RPCs are service-role only with RLS enabled. Browser clients never receive a service key. The incremental lookup and trigram migrations add indexes/functions without removing products, orders or history. Ordinary pages, search, checkout, price checks and scheduled syncs do not hydrate the whole catalog. Explicit full recovery and some legacy admin mutations still use the full transactional state.

PostgreSQL full-text indexing follows the [Supabase full-text search documentation](https://supabase.com/docs/guides/database/full-text-search).
