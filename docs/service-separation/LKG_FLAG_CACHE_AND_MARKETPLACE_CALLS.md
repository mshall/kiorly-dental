# Kiorly Dental: last-known-good flag cache and marketplace runtime calls

Stage 1 of the marketplace / provider-services separation (design: marketplace `Docs/SERVICE_SEPARATION_DESIGN.md`, section 8). Evidence labels: BUILT, FIXTURE_TESTED. Nothing here is DEPLOYED_TEST or VERIFIED_TEST.

## Before
Dental evaluated flags only from its own `flag_state` rows plus the manifest (engines `flagGate`). It never read the marketplace control-plane snapshot, so there was nothing to cache and no fail-closed behaviour for a control-plane outage.

## Now (opt in; standalone default is unchanged)
The consumer is the shared `@kiorly/flag-snapshot` module (kiorly-backend-components, slim pack, vendored tarball `vendor/kiorly-flag-snapshot-0.3.0.tgz`, see "Shared consumer" below); `src/flag-snapshot-cache.ts` is Dental's glue (settings, cache record, singleton). Switched on only by `KIORLY_CONTROL_PLANE_URL` (`KIORLY_FLAGS_URL` alone does not, it is the reference-feed origin elsewhere). A half-configured control plane (URL without `KIORLY_FLAGS_PRODUCT_KEY` and `KIORLY_FLAGS_SECRET`) refuses to start.
- Pulls the signed snapshot for product `kiorly-dental` (ETag, `KIORLY_FLAGS_POLL_MS`, default 30 s), verifies the signature, writes the last good copy atomically to `KIORLY_FLAGS_CACHE_PATH` (default in the OS temp dir: set it to a persistent volume), versioned, with the time it was last confirmed.
- Evaluation reads memory only. The cache can only restrict: a global (or `KIORLY_FLAGS_MARKET`) OFF, or a launch-locked flag whose gate the snapshot says is not satisfied, turns a flag off. It never turns a flag on. Per-organisation OFF values in the snapshot are not applied (they are keyed by Kiorly organisation ids); a practice is switched off by its own flag row.
- Fail closed: COLD (managed, no snapshot, no cache) and EXPIRED (older than `KIORLY_FLAGS_MAX_STALE_MS`, default 24 h, `0` = unbounded) hold launch-locked flags OFF; ordinary flags keep their last values. A cache file that fails verification is ignored.
- Monotonic and sticky (V20.2 s11): a validly signed snapshot with a LOWER version than the applied one is refused (`rejectedRollback` in the cache status, last good copy kept; equal version is idempotent); a deliberate reset of the origin's version counter needs the operator override `KIORLY_FLAGS_ACCEPT_VERSION_RESET=kiorly-dental`. An OFF is never lifted on this process's clock when its `expiresAt` passes: it stays OFF until a newer verified snapshot lifts it.
- Poll breaker: after 3 consecutive failures, probe every 5 minutes. State changes are logged once, versions and counts only.
- Metrics (`/metrics` gauges): `kd_flag_cache_age_seconds`, `kd_flag_cache_state_code` (0 fresh, 1 stale, 2 expired, 3 cold), `kd_flag_cache_refresh_failed_total`, `kd_flag_cache_consecutive_failures`, `kd_flag_cache_stale_reads_total`. Admin read: `GET /v1/ops/flag-cache` (KIORLY_ADMIN).
- Tests: `apps/dental-api/test/flag-cache.test.ts` (including the control-plane-down drill).

Rollout caution: the control-plane catalogue marks some Dental keys launch-locked that the Dental manifest does not (for example `dental.enabled`). With the cache on, such a key follows the snapshot gate bit. Confirm gate evidence for the `dental.*` keys in the control plane before setting `KIORLY_CONTROL_PLANE_URL` on an environment.

## Shared consumer (W222, replaces the in-repo copy)
- Source of truth: `kiorly-backend-components` `src/flag-snapshot/**`, packed with `node tools/pack-slim.mjs --contracts <extracted @kiorly/contracts 2.0.0> --out vendor` at the merged squash SHA `2e19bcb39257ba588f9267483860e62819989b47` (never `06ea519c`). Dental keeps the vendored-tarball convention of its other shared packages (`file:../../vendor/<name>.tgz` in `apps/dental-api/package.json`, lockfile integrity, `test/pins.test.ts`), because its CI installs with `npm ci` from committed tarballs and fetches no sibling repository. The tarball is deterministic (same bytes from TypeScript 6.0.3 and 7.1.2). Nothing is published anywhere.
- Re-pack: check out backend-components at the pinned commit, extract `vendor/kiorly-contracts-2.0.0.tgz` to a scratch folder, run the command above from this repository root with `--contracts <scratch>/package`, replace the tarball, bump the file name in `apps/dental-api/package.json` and `test/pins.test.ts` follows by name, `npm install --ignore-scripts`.
- Dental settings (`flagCacheConfig`): `urlEnv` only `KIORLY_CONTROL_PLANE_URL`, credentials required (refuses to start without key and secret), lenient snapshot shape, sticky OFF `always` and no satisfied-gate extension, both pinned after the environment is read. Cache record and path unchanged (`LegacyFormatFileStore`).
- Changed behaviour versus the previous copy (none changes a flag default; all restrict or add observability):
  1. D-RAD-3 (found by W222, not in the shared module's matrix): `blocks()` also treats a key the SNAPSHOT marks launch-locked as launch-locked at COLD/EXPIRED, even when the Dental manifest does not (for example `dental.enabled`). After a control-plane outage longer than `KIORLY_FLAGS_MAX_STALE_MS` (24 h) such a key closes instead of following its gate bit. Stricter, fail closed; COLD is unchanged (no snapshot, no key).
  2. `KIORLY_FLAGS_LOCAL_OFF` (comma-separated flag keys, names only) closes those flags at once: break-glass, narrows only. `KIORLY_FLAGS_TIMEOUT_MS` sets the request timeout (default 8 s as before). `KIORLY_FLAGS_HARD_VALIDITY_MS` only counts reads.
  3. `meta()` / `GET /v1/ops/flag-cache` is a superset of the old keys (`state` kept, plus `cacheState`, `rejectedSignature`, `restored`, `persistFailed`, ...).
  4. The cache loads asynchronously (`await cache.load()` before the poll starts); log lines use the shared wording inside the same JSON logger; the request header is `If-None-Match`.
  5. D-RAD-1 and D-RAD-2 are reproduced (`KIORLY_FLAGS_URL` ignored, half-configured control plane throws, process-wide hook).
- Tests: `apps/dental-api/test/flag-cache.test.ts`, `flag-cache-monotonic.test.ts` (kept; `await load()`, case-insensitive header lookup, `acceptVersionReset` is `false` instead of absent) and `flag-cache-shared.test.ts` (literal old record, written record format, pinned settings, changed behaviours). Evidence: FIXTURE_TESTED.

## Runtime calls from Dental to the marketplace API
| Call | Where | Timeout | Class | Protection |
|---|---|---|---|---|
| Flag snapshot GET (opt in) | `flag-snapshot-cache.ts` | 8 s | ESSENTIAL (config), served from cache | LKG cache, bounded staleness, poll breaker |
| Connection intake POST `/api/v1/partners/v1/connection-requests` | `kiorly-connect.ts` | 8 s | ESSENTIAL for onboarding (user initiated) | explicit error |
| Outbox webhook POST to the Kiorly Dental webhook (`KD_KIORLY_WEBHOOK_URL`) | `main.ts` `marketplaceSender` | 10 s (framework default) | ESSENTIAL, asynchronous | durable outbox, retry, dead letter |
| Reviews list and reply (engines reviews client) | `reviews.ts` | 10 s | NON-ESSENTIAL | breaker `PARTNER_API` (`guardedFetch`) |
| Medical-travel agency requests list and respond | `agency-requests.ts` (flag `dental.agency_requests`, launch-locked OFF) | 8 s | NON-ESSENTIAL | breaker `PARTNER_API` |
| Reference feed (procedure list), every 6 h | `terminology.ts` | 30 s per page | NON-ESSENTIAL, failure keeps the previous version | none needed (6-hourly) |

Other services (not the marketplace): Passport identity authorize (2 s, observe only) and workspace check (1.5 s), Kiorly Pay, Messaging Hub, Kiorly Pro calendar (3 s).
Inbound from the marketplace: plans admin and marketplace reads (HMAC), inbound inbox events, vertical routes.

Breaker (`src/marketplace-circuit.ts`): opens after 5 consecutive failures (network error, timeout, HTTP 5xx; 4xx counts as success), fails fast for 30 s, then one probe; `KIORLY_MARKETPLACE_BREAKER_THRESHOLD` and `KIORLY_MARKETPLACE_BREAKER_COOLDOWN_MS`. Tests: `test/marketplace-circuit.test.ts`.

## Open items (UNVERIFIED)
- Not run against the live control plane or kx-test; the drill is offline. Whether a `kiorly-dental` product registration and key exist in the TEST control plane is not verified.
- The cache directory must be on a persistent volume in the container; not verified on ECS.
- Per-organisation and market scoping of control-plane OFF values is not applied (see above).
