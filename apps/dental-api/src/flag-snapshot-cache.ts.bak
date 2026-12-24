import { mkdir, readFile, rename, rm, writeFile } from "node:fs/promises";
import { dirname, join } from "node:path";
import { tmpdir } from "node:os";
import { FlagSnapshotConsumer, flagSnapshotConfigFromEnv, CACHE_SCHEMA_VERSION } from "@kiorly/flag-snapshot";
import type { FlagSnapshotConsumerConfig, FlagSnapshotStore, SnapshotCacheState, StoredFlagSnapshot } from "@kiorly/flag-snapshot";

/**
 * Stage 1 of the marketplace/provider separation (design section 8, row "control plane down"): the last-known-good flag cache.
 *
 * The signed snapshot consumer itself (signed poll with ETag, verification, last-known-good, bounded staleness, cold start, anti-rollback, sticky OFF, poll breaker)
 * is the shared `@kiorly/flag-snapshot` module (kiorly-backend-components, slim pack; vendored tarball, never a copy). This file is Dental's glue only:
 *  - the settings (`flagCacheConfig`): standalone unless KIORLY_CONTROL_PLANE_URL is set; a half-configured control plane throws so the process refuses to start; KIORLY_FLAGS_URL is ignored;
 *    lenient snapshot shape (key and values); sticky OFF `always` and the satisfied-gate extension off are pinned after the environment is read, so the shared module's
 *    two extra switches (KIORLY_FLAGS_HOLD_EXPIRED_OFF, KIORLY_FLAGS_GATE_SATISFIED_MAX_STALE_MS) can never lift an expired OFF or hold a satisfied launch-locked flag open past the bound here;
 *  - the cache file path and format (`KIORLY_FLAGS_CACHE_PATH`, default in the OS temp dir; record `{ schema: 1, fetchedAt, etag, snapshot }`), kept byte compatible so an existing file
 *    keeps working and a rollback of this change still reads it (`LegacyFormatFileStore`);
 *  - the process-wide singleton and the one hook the flag evaluation calls (`flagBlockedByControlPlane`).
 *
 * The cache can only RESTRICT what the practice's own flag rows allow: a global (or configured-market) OFF in the snapshot turns a flag off, and a launch-locked flag whose gate the
 * snapshot says is not satisfied is off. It never turns anything on. Fail-closed rules for launch-locked flags: COLD (managed, no snapshot, no cache) => OFF; EXPIRED (older than
 * KIORLY_FLAGS_MAX_STALE_MS, default 24 h, 0 = unbounded) => OFF, ordinary flags keep their last values; a cache file whose signature does not verify is ignored (COLD).
 * Monotonic and sticky (V20.2 s11): a validly signed LOWER version is refused (rejectedRollback; equal is idempotent; accepted only through KIORLY_FLAGS_ACCEPT_VERSION_RESET=<product>);
 * an OFF is never lifted on this process's clock when its `expiresAt` passes. Standalone keeps today's behaviour exactly: the cache is not installed and nothing changes.
 *
 * Scope note: the snapshot's per-organisation OFF values are keyed by Kiorly organisation ids and are not applied here (a practice is switched off by its own flag row,
 * which only a Kiorly admin can change); global and market OFF values and the gate bit are applied. Logs and metrics carry versions, ages and counts only.
 *
 * Differences from the previous in-repo copy (all stricter or additive; listed in docs/service-separation/LKG_FLAG_CACHE_AND_MARKETPLACE_CALLS.md):
 * a snapshot-side launch lock is honoured at EXPIRED even when the Dental manifest does not mark the key; KIORLY_FLAGS_LOCAL_OFF (break-glass, narrows only) and KIORLY_FLAGS_TIMEOUT_MS exist;
 * the cache is loaded asynchronously; log lines carry the shared wording; `meta()` is a superset of the old keys.
 */
export type CacheState = SnapshotCacheState;
export type FlagCacheConfig = FlagSnapshotConsumerConfig & { cachePath: string };
type Env = Record<string, string | undefined>;
interface Deps { fetch?: typeof fetch; now?: () => number; log?: (line: string) => void }

export { SNAPSHOT_PATH } from "@kiorly/flag-snapshot";

/** null = standalone (no control plane configured). A half-configured control plane throws so the process refuses to start (fail closed). */
export function flagCacheConfig(env: Env, product: string): FlagCacheConfig | null {
  // only KIORLY_CONTROL_PLANE_URL switches the cache on: KIORLY_FLAGS_URL may already be set for other purposes (it is the origin fallback of the reference feed) and must not change behaviour
  if (!(env.KIORLY_CONTROL_PLANE_URL ?? "").trim()) return null;
  const shared = flagSnapshotConfigFromEnv(env, { product, urlEnv: ["KIORLY_CONTROL_PLANE_URL"], requireCredentials: true, strictShape: false, expiredOffHold: "always" });
  return {
    ...shared,
    // pinned AFTER the environment is read: Dental never had these two switches (see the file comment)
    expiredOffHold: "always", gateSatisfiedMaxStaleMs: null,
    cachePath: (env.KIORLY_FLAGS_CACHE_PATH ?? "").trim() || join(tmpdir(), `kiorly-flags-cache-${product}.json`),
  };
}

interface LegacyFile { schema: 1; fetchedAt: string; etag: string | null; snapshot: unknown }

/** The previous on-disk record, unchanged: `{ schema: 1, fetchedAt, etag, snapshot }`, atomic temp-file rename, mode 0600. The consumer re-verifies the signature of whatever `load` returns. */
export class LegacyFormatFileStore implements FlagSnapshotStore {
  private readonly path: string; private readonly product: string;
  constructor(path: string, product: string) { this.path = path; this.product = product; }
  async load(): Promise<StoredFlagSnapshot | null> {
    let raw: string;
    try { raw = await readFile(this.path, "utf8"); } catch (e) { if ((e as NodeJS.ErrnoException)?.code === "ENOENT") return null; throw new Error("flag cache is unreadable"); }
    let f: Partial<LegacyFile> | null;
    try { f = JSON.parse(raw) as Partial<LegacyFile> | null; } catch { throw new Error("flag cache is not valid JSON"); }
    if (!f || f.schema !== 1 || typeof f.fetchedAt !== "string" || !f.snapshot || typeof f.snapshot !== "object") throw new Error("flag cache has an unexpected shape");
    return { schemaVersion: CACHE_SCHEMA_VERSION, product: this.product, etag: typeof f.etag === "string" ? f.etag : null, payload: f.snapshot, fetchedAt: f.fetchedAt, lastAttemptAt: f.fetchedAt, lastError: null };
  }
  async save(r: StoredFlagSnapshot): Promise<void> {
    const file: LegacyFile = { schema: 1, fetchedAt: r.fetchedAt, etag: r.etag, snapshot: r.payload };
    const tmp = `${this.path}.${process.pid}.tmp`;
    try { await mkdir(dirname(this.path), { recursive: true }); await writeFile(tmp, JSON.stringify(file), { mode: 0o600 }); await rename(tmp, this.path); }
    catch { await rm(tmp, { force: true }).catch(() => undefined); throw new Error("flag cache could not be written"); }
  }
}

const defaultLog = (line: string) => console.log(JSON.stringify({ name: "flag_cache", msg: line }));

/** Thin facade over the shared consumer: Dental's names and call shapes (`load`, `state`, `blocks`, `meta`, `refresh`, `start`, `stop`) over `@kiorly/flag-snapshot`. No flag logic lives here. */
export class FlagSnapshotCache {
  readonly cfg: FlagCacheConfig; readonly consumer: FlagSnapshotConsumer;
  constructor(cfg: FlagCacheConfig, deps: Deps = {}) {
    this.cfg = cfg;
    const log = deps.log ?? defaultLog;
    this.consumer = new FlagSnapshotConsumer({ store: new LegacyFormatFileStore(cfg.cachePath, cfg.product), config: cfg, runtime: { ...(deps.fetch ? { fetch: deps.fetch } : {}), ...(deps.now ? { now: deps.now } : {}), log: (_level, message) => log(message) } });
  }
  /** Load the last good copy from disk. A missing, unreadable or unverifiable file leaves the cache cold. */
  load(): Promise<boolean> { return this.consumer.loadPersisted(); }
  state(now?: number): CacheState { return this.consumer.cacheState(now); }
  /** True when the control plane (through this cache) switches the flag OFF. `launchLocked` comes from the product's own manifest. Pure memory read. */
  blocks(key: string, launchLocked: boolean, now?: number): boolean { return this.consumer.blocks(key, { launchLocked, ...(now === undefined ? {} : { now }) }); }
  /** The shared PHI-free meta plus `state`, the key the previous copy used (metrics gauge and the admin read). */
  meta(now?: number) { const m = this.consumer.meta(now); return { ...m, state: m.cacheState }; }
  refresh(): Promise<boolean> { return this.consumer.refresh("manual"); }
  /** Poll in the background (startup refresh, then every KIORLY_FLAGS_POLL_MS); while the circuit is open probe at most every few minutes. */
  start(): void { this.consumer.startPolling(); }
  stop(): void { this.consumer.stopPolling(); }
}

let active: FlagSnapshotCache | null = null;
export function installFlagCache(c: FlagSnapshotCache | null): void { active = c; }
export function activeFlagCache(): FlagSnapshotCache | null { return active; }
/** The one hook the flag evaluation calls. No cache installed (standalone) = never blocks. */
export function flagBlockedByControlPlane(key: string, launchLocked: boolean): boolean { return active ? active.blocks(key, launchLocked) : false; }
