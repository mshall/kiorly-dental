/**
 * DS-2 SP-6 stage 1 (Dental): last-known-good flag snapshot cache.
 * Pure, offline (stub transaction clients, injected clock, synthetic rows only). Covers: healthy path identical to the raw flag_state read,
 * bounded staleness (KIORLY_FLAGS_MAX_STALE_MS, 0 disables the bound), cold start and beyond-bound holding protected (launch-locked) flags OFF
 * while ordinary flags keep their last-known values, per-organisation isolation and the bounded cache.
 */
import test, { afterEach, beforeEach } from "node:test";
import assert from "node:assert/strict";
import { effectiveFlags } from "../src/core.ts";
import {
  DEFAULT_FLAGS_MAX_STALE_MS, DEFAULT_FLAGS_STALE_ALERT_MS, FLAG_ROWS_SQL, FlagLkgCache, PROTECTED_FLAG_KEYS, flagLkgCache,
  flagsMaxStaleMs, flagsStaleAlertMs, isHeldOffWhenUnusable, isProtectedFlag, readFlagRows, readFlagRowsWithState, resetFlagLkgCacheForTests,
} from "../src/flag-lkg.ts";
import type { FlagRow } from "../src/flag-lkg.ts";

const NOW = 1_800_000_000_000;
const HOUR = 3_600_000;
const MIN = 60_000;
const LOCKED = "dental.marketplace"; // launch-locked (protected): ON only with gate evidence
const LOCKED_IMAGING = "dental.imaging"; // launch-locked (protected)
const ORDINARY = "dental.lab_work_orders"; // ordinary manifest flag, defaultOn true
const ORDINARY_OFF = "dental.queue"; // ordinary manifest flag, defaultOn true, turned OFF by its row
const UNDECLARED = "dental.custom_future"; // not in the manifest: healthy path keeps the row's value

const liveRows = (): FlagRow[] => [
  { key: LOCKED, enabled: true, gate_evidence: "GATE-1" },
  { key: LOCKED_IMAGING, enabled: true, gate_evidence: "GATE-2" },
  { key: ORDINARY, enabled: true, gate_evidence: null },
  { key: ORDINARY_OFF, enabled: false, gate_evidence: null },
  { key: UNDECLARED, enabled: true, gate_evidence: null },
];

type Query = (sql: string, params?: unknown[]) => Promise<{ rows: unknown[] }>;
function answering(rows: FlagRow[]): { calls: number; sql: string[]; params: unknown[][]; query: Query } {
  const src = { calls: 0, sql: [] as string[], params: [] as unknown[][], async query(sql: string, params?: unknown[]) { src.calls++; src.sql.push(sql); src.params.push(params ?? []); return { rows: rows.map((r) => ({ ...r })) }; } };
  return src;
}
function failing(message = "flag_state unavailable"): { calls: number; query: Query } {
  const src = { calls: 0, async query(): Promise<{ rows: unknown[] }> { src.calls++; throw new Error(message); } };
  return src;
}

let saved: { max?: string; stale?: string };
beforeEach(() => {
  saved = { max: process.env.KIORLY_FLAGS_MAX_STALE_MS, stale: process.env.KIORLY_FLAGS_STALE_ALERT_MS };
  delete process.env.KIORLY_FLAGS_MAX_STALE_MS;
  delete process.env.KIORLY_FLAGS_STALE_ALERT_MS;
});
afterEach(() => {
  if (saved.max === undefined) delete process.env.KIORLY_FLAGS_MAX_STALE_MS; else process.env.KIORLY_FLAGS_MAX_STALE_MS = saved.max;
  if (saved.stale === undefined) delete process.env.KIORLY_FLAGS_STALE_ALERT_MS; else process.env.KIORLY_FLAGS_STALE_ALERT_MS = saved.stale;
  resetFlagLkgCacheForTests();
});

test("env: KIORLY_FLAGS_MAX_STALE_MS defaults to 24h, 0 disables the bound, invalid keeps the default; protected keys are the launch-locked manifest flags", () => {
  assert.equal(DEFAULT_FLAGS_MAX_STALE_MS, 24 * HOUR);
  assert.equal(flagsMaxStaleMs({}), 24 * HOUR);
  assert.equal(flagsMaxStaleMs({ KIORLY_FLAGS_MAX_STALE_MS: "" }), 24 * HOUR);
  assert.equal(flagsMaxStaleMs({ KIORLY_FLAGS_MAX_STALE_MS: "0" }), null, "0 disables the bound");
  assert.equal(flagsMaxStaleMs({ KIORLY_FLAGS_MAX_STALE_MS: "60000" }), 60_000);
  assert.equal(flagsMaxStaleMs({ KIORLY_FLAGS_MAX_STALE_MS: "-5" }), 24 * HOUR);
  assert.equal(flagsMaxStaleMs({ KIORLY_FLAGS_MAX_STALE_MS: "abc" }), 24 * HOUR);
  assert.equal(flagsStaleAlertMs({}), DEFAULT_FLAGS_STALE_ALERT_MS);
  assert.equal(flagsStaleAlertMs({ KIORLY_FLAGS_STALE_ALERT_MS: "0" }), DEFAULT_FLAGS_STALE_ALERT_MS);
  assert.equal(flagsStaleAlertMs({ KIORLY_FLAGS_STALE_ALERT_MS: "1000" }), 1000);
  assert.ok(PROTECTED_FLAG_KEYS.includes(LOCKED) && PROTECTED_FLAG_KEYS.includes(LOCKED_IMAGING));
  assert.ok(!PROTECTED_FLAG_KEYS.includes(ORDINARY));
  assert.equal(isProtectedFlag(LOCKED), true);
  assert.equal(isHeldOffWhenUnusable(UNDECLARED), true, "a key the manifest does not declare is held off when the snapshot is unusable");
  assert.equal(isHeldOffWhenUnusable(ORDINARY), false);
});

test("healthy path: the exact live read the callers ran before is returned unchanged and recorded; a live change always wins over the cache", async () => {
  let t = NOW;
  const cache = new FlagLkgCache({ now: () => t });
  const src = answering(liveRows());
  const rows = await readFlagRows(src, "org-1", cache);
  assert.deepEqual(src.sql, [FLAG_ROWS_SQL]);
  assert.deepEqual(src.params, [["org-1"]]);
  assert.equal(FLAG_ROWS_SQL, "select key, enabled, gate_evidence from flag_state where org_id=$1", "the wired callers run the same SQL as before");
  assert.deepEqual(rows, liveRows(), "the live rows are returned exactly as read");
  assert.deepEqual([...effectiveFlags(rows)].sort(), [...effectiveFlags(liveRows())].sort(), "evaluation is exactly what effectiveFlags gave before the cache existed");
  const on = effectiveFlags(rows);
  assert.ok(on.has(LOCKED), "launch-locked flag with gate evidence stays ON on the healthy path");
  assert.ok(on.has(LOCKED_IMAGING));
  assert.ok(on.has(ORDINARY));
  assert.ok(!on.has(ORDINARY_OFF));
  assert.ok(on.has(UNDECLARED), "an undeclared key keeps the row's value on the healthy path");
  assert.equal(cache.state("org-1"), "FRESH");
  assert.equal((await readFlagRowsWithState(answering([]), "org-1", cache)).source, "live");

  t += MIN;
  const changed = liveRows().map((r) => (r.key === LOCKED ? { ...r, enabled: false } : r));
  const rows2 = await readFlagRows(answering(changed), "org-1", cache);
  assert.ok(!effectiveFlags(rows2).has(LOCKED), "a flag turned off in flag_state is OFF immediately: a healthy read is never served from the cache");
  assert.equal(src.calls, 1, "only the first stub was called; the cache recording does not replace live reads");
});

test("source unavailable: cached rows serve while FRESH/STALE; beyond the 24h bound protected flags are held OFF and ordinary flags keep their last-known values; recovery refreshes", async () => {
  let t = NOW;
  const cache = new FlagLkgCache({ now: () => t });
  await readFlagRows(answering(liveRows()), "org-1", cache);
  const down = failing();

  t += MIN;
  let r = await readFlagRowsWithState(down, "org-1", cache);
  assert.equal(r.source, "last-known-good");
  assert.equal(r.state, "FRESH");
  assert.equal(r.protectedHeldOff, false);
  assert.ok(effectiveFlags(r.rows).has(LOCKED), "within the bound a launch-locked flag keeps its last-known value (with its gate evidence)");
  assert.ok(effectiveFlags(r.rows).has(LOCKED_IMAGING));

  t += 15 * MIN;
  r = await readFlagRowsWithState(down, "org-1", cache);
  assert.equal(r.state, "STALE");
  assert.equal(r.protectedHeldOff, false);
  let on = effectiveFlags(r.rows);
  assert.ok(on.has(LOCKED) && on.has(ORDINARY) && on.has(UNDECLARED), "STALE keeps the last-known snapshot");
  assert.ok(!on.has(ORDINARY_OFF), "a row that was OFF stays OFF");

  t = NOW + 24 * HOUR + 1;
  r = await readFlagRowsWithState(down, "org-1", cache);
  assert.equal(r.state, "EXPIRED");
  assert.equal(r.protectedHeldOff, true);
  on = effectiveFlags(r.rows);
  assert.equal(on.has(LOCKED), false, "launch-locked (protected) flag held OFF beyond staleness even though the cache had it ON with evidence");
  assert.equal(on.has(LOCKED_IMAGING), false, "every launch-locked flag is held OFF beyond staleness");
  assert.equal(on.has(ORDINARY), true, "ordinary flags keep their last-known value");
  assert.equal(on.has(ORDINARY_OFF), false, "ordinary flags keep their last-known value (OFF stays OFF)");
  assert.equal(on.has(UNDECLARED), false, "an undeclared key is not resurrected from an expired snapshot");
  for (const k of PROTECTED_FLAG_KEYS) assert.equal(on.has(k), false, `protected ${k} must be OFF beyond the staleness bound`);
  assert.ok(down.calls >= 3, "every fallback really tried the live source first");

  t += 5 * MIN;
  const recovered = await readFlagRowsWithState(answering(liveRows()), "org-1", cache);
  assert.equal(recovered.source, "live");
  assert.equal(recovered.state, "FRESH");
  assert.equal(recovered.protectedHeldOff, false);
  assert.equal(cache.state("org-1", t), "FRESH", "a successful read refreshes the snapshot");
  assert.ok(effectiveFlags(recovered.rows).has(LOCKED), "recovery restores the protected flag");
});

test("KIORLY_FLAGS_MAX_STALE_MS=0 disables the staleness bound; a custom bound expires protected flags at the configured age", async () => {
  let t = NOW;
  process.env.KIORLY_FLAGS_MAX_STALE_MS = "0";
  const cache = new FlagLkgCache({ now: () => t });
  await readFlagRows(answering(liveRows()), "org-1", cache);
  t += 72 * HOUR;
  const unbounded = await readFlagRowsWithState(failing(), "org-1", cache);
  assert.equal(unbounded.state, "STALE");
  assert.equal(unbounded.protectedHeldOff, false);
  assert.ok(effectiveFlags(unbounded.rows).has(LOCKED), "0 disables the bound: protected flags keep their last-known value");

  process.env.KIORLY_FLAGS_MAX_STALE_MS = String(2 * HOUR);
  t += 1;
  const expired = await readFlagRowsWithState(failing(), "org-1", cache);
  assert.equal(expired.state, "EXPIRED", "age 73h > custom bound 2h: the cached snapshot was recorded 72h ago");
  assert.equal(expired.protectedHeldOff, true);
  assert.equal(effectiveFlags(expired.rows).has(LOCKED), false);
  assert.equal(effectiveFlags(expired.rows).has(ORDINARY), true);
});

test("cold start (no cached snapshot, source unavailable): protected flags are held OFF, ordinary flags follow their manifest defaults, nothing throws", async () => {
  const cache = new FlagLkgCache({ now: () => NOW });
  const r = await readFlagRowsWithState(failing(), "org-cold", cache);
  assert.equal(r.source, "last-known-good");
  assert.equal(r.state, "COLD");
  assert.equal(r.protectedHeldOff, true);
  assert.deepEqual(r.rows, []);
  const on = effectiveFlags(r.rows);
  for (const k of PROTECTED_FLAG_KEYS) assert.equal(on.has(k), false, `protected ${k} must be OFF on a cold start`);
  assert.equal(on.has(LOCKED), false);
  assert.equal(on.has(LOCKED_IMAGING), false);
  assert.equal(on.has(ORDINARY), true, "ordinary manifest defaultOn flags follow the documented no-row default");
  assert.equal(on.has("dental.enabled"), true, "the ordinary master flag follows its manifest default (defaultOn)");
});

test("the cache is per organisation and bounded: another practice's rows never leak, the oldest organisation is evicted", async () => {
  const cache = new FlagLkgCache({ now: () => NOW, maxOrgs: 2 });
  await readFlagRows(answering(liveRows()), "org-a", cache);
  await readFlagRows(answering([]), "org-b", cache);
  const a = await readFlagRowsWithState(failing(), "org-a", cache);
  assert.ok(effectiveFlags(a.rows).has(LOCKED), "org-a keeps its own snapshot");
  const b = await readFlagRowsWithState(failing(), "org-b", cache);
  assert.equal(effectiveFlags(b.rows).has(LOCKED), false, "org-b's empty snapshot does not inherit org-a's flags");
  assert.equal(effectiveFlags(b.rows).has(ORDINARY), true, "org-b keeps the manifest default from its own (empty) snapshot");
  await readFlagRows(answering(liveRows()), "org-c", cache);
  assert.equal(cache.size(), 2);
  assert.equal(cache.state("org-a"), "COLD", "the oldest entry was evicted, so org-a fails closed until its next live read");
});

test("the process-wide cache is reset by its test seam", async () => {
  assert.equal(flagLkgCache.size(), 0);
  await readFlagRows(answering(liveRows()), "org-global");
  assert.equal(flagLkgCache.state("org-global"), "FRESH");
  resetFlagLkgCacheForTests();
  assert.equal(flagLkgCache.size(), 0);
  assert.equal(flagLkgCache.state("org-global"), "COLD");
});
