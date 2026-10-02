# Deployment status - 24 September 2026

## Epic local catalog release

Staging web deployment `88cc6ec2-4142-4675-b7a7-bbc5373ac17e` is the final release; the repaired Railway worker deployment remains successful and unchanged. Two migrations added targeted provider-batch lookups and indexed typo search. `CATALOG_AUTO_SYNC=true` now queues one daily incremental job. Its first run completed after four source pages: 397 changed offers processed, 216 new games created and 181 existing games updated. The stored catalog now has 3,247 games; existing orders remained at 16. Source content enrichment runs in batches of three outside customer page loads.

Lint, TypeScript, all 141 unit/database tests, 11 browser scenarios and the production build passed. Hosted Epic enable/disable, pagination, search, mobile/desktop home/list/detail pages, live single-game checkout price verification and the worker endpoint passed. The first 12-game response was 3,603 bytes; the phone and desktop pages had no horizontal overflow or browser exceptions. Fortnite returned the same daily snapshot on repeated visits with no refresh-attempt increase. Railway web/worker error-filtered logs had zero new lines. One Supabase `40001` concurrent-write retry occurred during the scheduled sync and recovered; the job completed without an error.

Customer pages, search, checkout and scheduled syncs no longer hydrate the entire game catalog. Explicit full admin recovery and some legacy admin mutations still use the full transactional state. Production was not promoted.

## Previous reliability release

Staging deployment `8df7ef21-a4fe-4099-8efc-04eff5c9a19b` is successful. Lint, TypeScript, production build, 139 unit/database tests and 11 browser scenarios pass. Final hosted navigation has zero aborted requests, failed requests or browser exceptions. Shop double-click protection, failure retention and retry pass; page visits leave the daily refresh count unchanged. The repaired worker is unchanged and continues successful runs. All 3,031 games and 15 existing orders are retained. See [reliability report](reliability-performance.md) for measurements, migrations and daily-reset behavior.

The catalog verification below records the preceding release.

The preceding catalog refactor used the dedicated YeneLoot Supabase project (wfejfkvnyksxzrirumur). No unrelated project was changed. At that release, 3,031 games were indexed and automatic expansion was disabled; the newer Epic local catalog release above supersedes those counts and scheduling settings.

## Verification

- 135 unit/database tests passed across 16 files.
- All 11 browser scenarios passed, covering provider toggles, mobile layouts, checkout, payments, chat, delivery and order history.
- The long-store-name mobile regression check passed after fixing footer overflow found on staging.
- Lint, type-check and production build passed.
- Hosted acceptance passed: Epic enabled and disabled, search/navigation/home/detail visibility, sync rejection, queued-job cancellation and re-enabling.
- Mobile storefront and admin layouts passed. The catalog response is 3,581 bytes for 12 games; an observed request took 2.28 seconds from the test machine (not an Ethiopia network benchmark).
- All 3,031 games and 14 existing staging orders were preserved. Epic was restored to enabled and the synthetic sync test job was removed.
- Web health returned ready; the worker endpoint returned HTTP 200. Railway reports both services successful, and the existing cron worker continues recording completed runs.
- A hosted checkout probe reached policy validation after a successful live provider price check. Policy acceptance was deliberately withheld, so no order or payment was created. Responsive image loading was also verified (lazy, optimized, 195-pixel source at the tested phone viewport).

## Hosting

- [Staging store](https://yeneloot-web-staging.up.railway.app)
- Railway project: d4939e9c-504e-4c70-9aa1-33438ac81e4f.
- Web service: b13b0aa7-3f54-42a4-940e-86f421467beb.
- Final catalog/mobile deployment: 615018a4-31d2-4bbc-8bb5-1d9471afd114.
- Existing worker: 549d43b8-65a8-4481-a0df-4dcdea0e617c. Its repaired configuration was preserved. No worker redeployment or repair was performed.
- Earlier production-service preparation was not promoted as part of this staging release.

Staging still has test branding, QA orders and a test-only manual payment method. This is not a production launch. Real payment accounts, SMTP, Google OAuth and automatic Epic friendship verification were not configured by this refactor.

Steam, PlayStation, Xbox and Gift Cards are disabled manual-provider templates without live source integrations. See [catalog architecture](catalog-architecture.md) for enabling providers, registering adapters and cache behavior.

## Security

The new catalog index and RPCs are service-role only. RLS with no public policy is intentional for this internal index. Existing authorization-helper advisories and disabled leaked-password protection remain outside this catalog change; see [Supabase function advisory](https://supabase.com/docs/guides/database/database-linter?lint=0029_authenticated_security_definer_function_executable) and [password protection](https://supabase.com/docs/guides/auth/password-security#password-strength-and-leaked-password-protection). Customer-isolation tests pass. Credentials and QA artifacts remain in ignored local files.
