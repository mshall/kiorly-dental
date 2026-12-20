/**
 * DS-2 SP-6 stage 1 for Kiorly Dental: last-known-good (LKG) flag snapshot cache.
 *
 * Dental's flag authority is the practice's own `flag_state` rows, read per organisation and evaluated by the shared `@kiorly/engines` flagGate
 * (`effectiveFlags` in core.ts, unchanged). This module keeps the rows of the last successful read, per organisation, in process memory:
 *  - the healthy path is untouched: a successful read records the rows and returns exactly those rows (the live answer always wins);
 *  - when the flag source cannot be read, the last-known-good rows are evaluated instead, so ordinary capabilities keep their last values;
 *  - launch-locked (protected) flags and any key the manifest does not declare are held OFF on a cold start (nothing cached yet) and once the
 *    cached snapshot is older than the staleness bound (KIORLY_FLAGS_MAX_STALE_MS, default 24 h; 0 disables the bound) — never fail open;
 *  - FRESH / STALE are alerting states only: cached rows are still served with protected flags as they were; EXPIRED holds them OFF.
 *
 * In-memory on purpose: no schema or migration change, and after a restart the cache is COLD until the first successful read (protected flags
 * therefore fail closed during a source outage that spans a restart). Nothing here logs row values: only counts and state are kept.
 */
import { dentalManifest } from "@kiorly/dental-domain";

export type FlagRow = { key: string; enabled: boolean; gate_evidence?: string | null };
export type FlagCacheState = "COLD" | "FRESH" | "STALE" | "EXPIRED";

export const FLAGS_MAX_STALE_ENV = "KIORLY_FLAGS_MAX_STALE_MS";
export const FLAGS_STALE_ALERT_ENV = "KIORLY_FLAGS_STALE_ALERT_MS";
/** Bounded staleness: beyond this age launch-locked flags are held OFF. Override with KIORLY_FLAGS_MAX_STALE_MS; 0 disables the bound. */
export const DEFAULT_FLAGS_MAX_STALE_MS = 24 * 60 * 60 * 1000;
/** Age at which the cache is reported STALE (alerting only). */
export const DEFAULT_FLAGS_STALE_ALERT_MS = 10 * 60 * 1000;
const DEFAULT_MAX_ORGS = 1000;

type Env = Record<string, string | undefined>;
const envValue = (env: Env, name: string): string | undefined => { const v = env[name]?.trim(); return v ? v : undefined; };

/** Maximum snapshot age before protected flags are held OFF; null = unbounded (KIORLY_FLAGS_MAX_STALE_MS=0). Invalid values keep the default. */
export function flagsMaxStaleMs(env: Env = process.env): number | null {
  const raw = envValue(env, FLAGS_MAX_STALE_ENV);
  if (raw === undefined) return DEFAULT_FLAGS_MAX_STALE_MS;
  const n = Number(raw);
  if (!Number.isFinite(n) || n < 0) return DEFAULT_FLAGS_MAX_STALE_MS;
  return n === 0 ? null : n;
}

/** Age at which the cache is reported STALE; invalid or non-positive values keep the default. */
export function flagsStaleAlertMs(env: Env = process.env): number {
  const raw = envValue(env, FLAGS_STALE_ALERT_ENV);
  const n = raw === undefined ? NaN : Number(raw);
  return Number.isFinite(n) && n > 0 ? n : DEFAULT_FLAGS_STALE_ALERT_MS;
}

const KNOWN_FLAGS: ReadonlySet<string> = new Set(dentalManifest.featureFlags.map((f) => f.key));
const LAUNCH_LOCKED: ReadonlySet<string> = new Set(dentalManifest.featureFlags.filter((f) => f.launchLocked).map((f) => f.key));

/** Launch-locked flags are protected: they are held OFF whenever the snapshot is not usable (cold start or beyond the staleness bound). */
export const PROTECTED_FLAG_KEYS: readonly string[] = [...LAUNCH_LOCKED];
export const isProtectedFlag = (key: string): boolean => LAUNCH_LOCKED.has(key);
/** A key is held OFF when the snapshot is not usable if it is launch-locked (protected) or the manifest does not declare it. */
export const isHeldOffWhenUnusable = (key: string): boolean => LAUNCH_LOCKED.has(key) || !KNOWN_FLAGS.has(key);

type Entry = { rows: FlagRow[]; fetchedAt: number };

export class FlagLkgCache {
  private readonly entries = new Map<string, Entry>();
  private readonly clock: () => number;
  private readonly maxOrgs: number;
  constructor(opts: { now?: () => number; maxOrgs?: number } = {}) {
    this.clock = opts.now ?? Date.now;
    this.maxOrgs = opts.maxOrgs != null && opts.maxOrgs > 0 ? opts.maxOrgs : DEFAULT_MAX_ORGS;
  }
  now(): number { return this.clock(); }
  /** Record a successful read. Rows are copied to plain key/enabled/gate_evidence objects, so a later driver mutation cannot change the snapshot. */
  record(orgId: string, rows: readonly FlagRow[]): void {
    this.entries.delete(orgId);
    this.entries.set(orgId, { fetchedAt: this.clock(), rows: rows.map((r) => ({ key: String(r.key), enabled: !!r.enabled, gate_evidence: r.gate_evidence ?? null })) });
    for (const oldest of this.entries.keys()) { if (this.entries.size <= this.maxOrgs) break; this.entries.delete(oldest); }
  }
  /** Pure read: cache state at `now` (default: the injected clock). COLD = nothing cached; FRESH/STALE/EXPIRED = age of the cached snapshot. */
  state(orgId: string, now: number = this.clock()): FlagCacheState {
    const e = this.entries.get(orgId); if (!e) return "COLD";
    const age = Math.max(0, now - e.fetchedAt);
    const max = flagsMaxStaleMs();
    if (max !== null && age > max) return "EXPIRED";
    return age > flagsStaleAlertMs() ? "STALE" : "FRESH";
  }
  /**
   * Rows to evaluate when the live flag source cannot be read at `now`.
   *  - COLD: no snapshot exists → no rows → manifest defaults; every launch-locked/protected flag stays OFF (no gate evidence).
   *  - EXPIRED: last-known rows minus the held-off keys: launch-locked flags become explicitly OFF with no gate evidence, undeclared keys are dropped,
   *    ordinary manifest flags keep their last-known values.
   *  - FRESH / STALE: the last-known rows exactly as recorded (protected flags stay as they were).
   */
  fallback(orgId: string, now: number = this.clock()): { rows: FlagRow[]; state: FlagCacheState; protectedHeldOff: boolean } {
    const state = this.state(orgId, now);
    const e = this.entries.get(orgId);
    if (!e) return { rows: [], state, protectedHeldOff: true };
    if (state === "EXPIRED") {
      const ordinary = e.rows.filter((r) => !isHeldOffWhenUnusable(r.key)).map((r) => ({ ...r }));
      const locked = [...LAUNCH_LOCKED].map((key) => ({ key, enabled: false, gate_evidence: null as string | null }));
      return { rows: ordinary.concat(locked), state, protectedHeldOff: true };
    }
    return { rows: e.rows.map((r) => ({ ...r })), state, protectedHeldOff: false };
  }
  clear(): void { this.entries.clear(); }
  size(): number { return this.entries.size; }
}

/** Process-wide last-known-good cache used by the flag read path. */
export const flagLkgCache = new FlagLkgCache();

/** Test seam: forget every cached snapshot (the process starts COLD again). */
export function resetFlagLkgCacheForTests(): void { flagLkgCache.clear(); }

/** The organisation's flag rows, read from `flag_state`: the exact SQL every wired caller ran before. */
export const FLAG_ROWS_SQL = "select key, enabled, gate_evidence from flag_state where org_id=$1";

/** Minimal shape of the transaction client read here (a `pg` Tx satisfies it); kept structural so tests need no database. */
export type FlagQueryable = { query(sql: string, params?: unknown[]): Promise<{ rows: unknown[] }> };

export type FlagRead = { rows: FlagRow[]; source: "live" | "last-known-good"; state: FlagCacheState; protectedHeldOff: boolean };

/**
 * Read the organisation's flag rows through the LKG cache: the live rows when `flag_state` answers (and they become the last-known-good snapshot),
 * else the cached snapshot under the staleness bound, with protected flags held OFF when it is COLD or EXPIRED. Never throws from the flag read.
 */
export async function readFlagRowsWithState(c: FlagQueryable, orgId: string, cache: FlagLkgCache = flagLkgCache): Promise<FlagRead> {
  try {
    const res = await c.query(FLAG_ROWS_SQL, [orgId]);
    const rows = (res.rows ?? []) as FlagRow[];
    cache.record(orgId, rows);
    return { rows, source: "live", state: cache.state(orgId), protectedHeldOff: false };
  } catch {
    const fb = cache.fallback(orgId);
    return { rows: fb.rows, source: "last-known-good", state: fb.state, protectedHeldOff: fb.protectedHeldOff };
  }
}

/**
 * Drop-in replacement for the raw `flag_state` read a caller ran before: the live rows on success (identical to the old query), else the
 * last-known-good rows. Callers keep evaluating with `effectiveFlags`, so the shared flagGate rules are unchanged.
 */
export async function readFlagRows(c: FlagQueryable, orgId: string, cache: FlagLkgCache = flagLkgCache): Promise<FlagRow[]> {
  return (await readFlagRowsWithState(c, orgId, cache)).rows;
}
