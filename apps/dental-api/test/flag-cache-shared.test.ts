import { test, beforeEach, afterEach } from "node:test";
import assert from "node:assert/strict";
import { mkdtempSync, writeFileSync, readFileSync, statSync, rmSync } from "node:fs";
import { join } from "node:path";
import { tmpdir } from "node:os";
import { signSnapshot } from "@kiorly/contracts";
import { effectiveFlags } from "../src/core.ts";
import { FlagSnapshotCache, flagCacheConfig, flagBlockedByControlPlane, installFlagCache, activeFlagCache } from "../src/flag-snapshot-cache.ts";

// Dental consumes the shared signed flag snapshot consumer (@kiorly/flag-snapshot, slim pack of kiorly-backend-components). These tests pin Dental's glue: its settings factory,
// the unchanged on-disk cache record, the two switches the shared module has and Dental never had, and the documented changed behaviours. Offline, synthetic data.
const SECRET = "test-flags-secret-0123456789";
const LOCKED = "dental.marketplace"; const ORDINARY = "dental.lab_work_orders"; const SNAP_ONLY_LOCKED = "dental.snapshot_only_lock";
const HOUR = 3_600_000;
let dir = ""; let clock = 1_800_000_000_000;
const rows = [{ key: LOCKED, enabled: true, gate_evidence: "GDN1-synthetic" }, { key: ORDINARY, enabled: true, gate_evidence: null }];
type F = Record<string, unknown>;
const entry = (key: string, o: F = {}) => ({ key, class: "MODULE", scopes: ["GLOBAL"], dependsOn: [], launchLocked: false, gateSatisfied: true, values: {}, ...o });
const snap = (version: number, flags: F[], secret = SECRET) => { const base = { product: "kiorly-dental", version, generatedAt: "2026-12-26T10:00:00.000Z", flags }; return { ...base, signature: signSnapshot(secret, base) }; };
const env = (over: Record<string, string> = {}) => ({ KIORLY_CONTROL_PLANE_URL: "http://cp.test", KIORLY_FLAGS_PRODUCT_KEY: "ff_dental_test", KIORLY_FLAGS_SECRET: SECRET, KIORLY_FLAGS_CACHE_PATH: join(dir, "cache.json"), ...over });
const cfg = (over: Record<string, string> = {}) => flagCacheConfig(env(over), "kiorly-dental")!;
const json = (b: unknown, status = 200, h: Record<string, string> = {}) => new Response(JSON.stringify(b), { status, headers: h });
const make = (c = cfg(), f?: typeof fetch) => new FlagSnapshotCache(c, { now: () => clock, log: () => {}, ...(f ? { fetch: f } : {}) });
const serving = (b: unknown) => (async () => json(b)) as unknown as typeof fetch;

beforeEach(() => { dir = mkdtempSync(join(tmpdir(), "kd-flagshared-")); installFlagCache(null); });
afterEach(() => { installFlagCache(null); rmSync(dir, { recursive: true, force: true }); });

// ---- cache file: path and format are unchanged -------------------------------------------------------------------------------------------------------------------------------------

// A record exactly as the previous in-repo copy wrote it (signed with the fixed secret below): { schema, fetchedAt, etag, snapshot }.
const OLD_SECRET = "legacy-record-secret-0123456789";
const OLD_RECORD = '{"schema":1,"fetchedAt":"2026-12-20T08:00:05.000Z","etag":"\\"v41\\"","snapshot":{"product":"kiorly-dental","version":41,"generatedAt":"2026-12-20T08:00:00.000Z","flags":[{"key":"dental.lab_work_orders","class":"MODULE","scopes":["GLOBAL"],"dependsOn":[],"launchLocked":false,"gateSatisfied":true,"values":{"global":"OFF"}},{"key":"dental.marketplace","class":"LAUNCH_LOCKED","scopes":["GLOBAL","MARKET","ORG"],"dependsOn":[],"launchLocked":true,"gateSatisfied":true,"values":{}}],"signature":"glVUil3b-6zgLncVtkbo8e1N7DF0ldrlWYGRNrpp3Wc"}}';

test("a literal old-format cache record loads: version, age anchor, ETag and the OFF are all honoured", async () => {
  writeFileSync(join(dir, "cache.json"), OLD_RECORD);
  clock = Date.parse("2026-12-20T08:05:00.000Z");
  const seen: Record<string, string>[] = [];
  const c = make(cfg({ KIORLY_FLAGS_SECRET: OLD_SECRET }), (async (_u: string, init: { headers: Record<string, string> }) => { seen.push(init.headers); return new Response(null, { status: 304 }); }) as unknown as typeof fetch);
  assert.equal(await c.load(), true);
  installFlagCache(c);
  assert.equal(c.state(), "FRESH", "the age anchor is the record's fetchedAt: 5 minutes ago is inside the 10 minute alert bound");
  clock += 2 * HOUR; assert.equal(c.state(), "STALE", "and 2 h later it is stale, still served"); clock -= 2 * HOUR;
  assert.equal(c.meta().version, 41);
  assert.equal(c.blocks(ORDINARY, false), true, "the persisted global OFF applies");
  assert.equal(c.blocks(LOCKED, true), false, "gate satisfied, nothing blocks it");
  assert.equal(await c.refresh(), true);
  assert.equal(Object.entries(seen[0]!).find(([k]) => k.toLowerCase() === "if-none-match")?.[1], '"v41"', "the persisted ETag is sent back");
});

test("a literal old-format record verified with the WRONG secret, or edited, is ignored (cold)", async () => {
  writeFileSync(join(dir, "cache.json"), OLD_RECORD);
  const wrong = make(cfg()); await wrong.load(); assert.equal(wrong.state(), "COLD");
  writeFileSync(join(dir, "cache.json"), OLD_RECORD.replace('"version":41', '"version":99'));
  const edited = make(cfg({ KIORLY_FLAGS_SECRET: OLD_SECRET })); await edited.load(); assert.equal(edited.state(), "COLD");
  writeFileSync(join(dir, "cache.json"), "{not json"); const junk = make(cfg()); assert.equal(await junk.load(), false); assert.equal(junk.state(), "COLD");
  writeFileSync(join(dir, "cache.json"), JSON.stringify({ schemaVersion: 1, product: "kiorly-dental", payload: {} })); const other = make(cfg()); assert.equal(await other.load(), false);
});

test("what is written keeps the old record: exactly { schema: 1, fetchedAt, etag, snapshot }, mode 0600, at KIORLY_FLAGS_CACHE_PATH; the default path is unchanged", async () => {
  const body = snap(3, [entry(ORDINARY)]);
  const c = make(cfg(), (async () => json(body, 200, { etag: '"v3"' })) as unknown as typeof fetch);
  assert.equal(await c.refresh(), true);
  const raw = JSON.parse(readFileSync(join(dir, "cache.json"), "utf8")) as Record<string, unknown>;
  assert.deepEqual(Object.keys(raw).sort(), ["etag", "fetchedAt", "schema", "snapshot"]);
  assert.equal(raw.schema, 1); assert.equal(raw.etag, '"v3"'); assert.equal(raw.fetchedAt, new Date(clock).toISOString()); assert.deepEqual(raw.snapshot, body);
  assert.equal(statSync(join(dir, "cache.json")).mode & 0o777, 0o600);
  // a second process (restart) reads what the first wrote
  const again = make(); assert.equal(await again.load(), true); assert.equal(again.meta().version, 3);
  assert.equal(flagCacheConfig({ KIORLY_CONTROL_PLANE_URL: "http://cp.test", KIORLY_FLAGS_PRODUCT_KEY: "k", KIORLY_FLAGS_SECRET: SECRET }, "kiorly-dental")!.cachePath, join(tmpdir(), "kiorly-flags-cache-kiorly-dental.json"));
});

test("a 304 rewrites the record with the new age anchor and nothing else; a failed poll leaves the file's snapshot alone", async () => {
  let mode: "200" | "304" | "down" = "200";
  const f = (async () => { if (mode === "down") throw new Error("down"); return mode === "304" ? new Response(null, { status: 304 }) : json(snap(5, [entry(ORDINARY)]), 200, { etag: '"v5"' }); }) as unknown as typeof fetch;
  const c = make(cfg(), f); await c.refresh(); const first = JSON.parse(readFileSync(join(dir, "cache.json"), "utf8"));
  clock += 20 * 60_000; mode = "304"; await c.refresh();
  const second = JSON.parse(readFileSync(join(dir, "cache.json"), "utf8"));
  assert.equal(second.fetchedAt, new Date(clock).toISOString()); assert.deepEqual(second.snapshot, first.snapshot); assert.equal(second.etag, first.etag);
  clock += HOUR; mode = "down"; await c.refresh();
  assert.equal(JSON.parse(readFileSync(join(dir, "cache.json"), "utf8")).fetchedAt, second.fetchedAt, "an outage never moves the age anchor");
});

// ---- Dental's settings ------------------------------------------------------------------------------------------------------------------------------------------------------------

test("settings factory: standalone unless KIORLY_CONTROL_PLANE_URL, KIORLY_FLAGS_URL ignored (D-RAD-1), a half-configured control plane throws, defaults are Dental's", () => {
  assert.equal(flagCacheConfig({}, "kiorly-dental"), null);
  assert.equal(flagCacheConfig({ KIORLY_FLAGS_URL: "http://origin.test" }, "kiorly-dental"), null);
  assert.throws(() => flagCacheConfig({ KIORLY_CONTROL_PLANE_URL: "http://cp.test", KIORLY_FLAGS_PRODUCT_KEY: "k" }, "kiorly-dental"), /KIORLY_FLAGS_SECRET/);
  assert.throws(() => flagCacheConfig({ KIORLY_CONTROL_PLANE_URL: "http://cp.test", KIORLY_FLAGS_SECRET: "s" }, "kiorly-dental"), /KIORLY_FLAGS_PRODUCT_KEY/);
  const c = cfg({ KIORLY_CONTROL_PLANE_URL: "http://cp.test///", KIORLY_FLAGS_MARKET: "eg" });
  assert.equal(c.controlPlaneUrl, "http://cp.test"); assert.equal(c.product, "kiorly-dental"); assert.equal(c.productKey, "ff_dental_test");
  assert.equal(c.pollMs, 30_000); assert.equal(c.staleMs, 10 * 60_000); assert.equal(c.maxStaleMs, 24 * HOUR); assert.equal(c.timeoutMs, 8000);
  assert.equal(c.breakerThreshold, 3); assert.equal(c.breakerProbeMs, 5 * 60_000); assert.equal(c.backoff, "breaker"); assert.equal(c.strictShape, false); assert.equal(c.market, "EG");
  assert.equal(cfg({ KIORLY_FLAGS_MAX_STALE_MS: "0" }).maxStaleMs, null, "0 = unbounded"); assert.equal(cfg({ KIORLY_FLAGS_MAX_STALE_MS: "-5" }).maxStaleMs, 24 * HOUR);
  assert.equal(cfg({ KIORLY_FLAGS_POLL_MS: "10" }).pollMs, 30_000, "a poll below 1 s falls back to the default");
});

test("sticky OFF stays `always` and the satisfied-gate extension stays off whatever the environment says (the two switches Dental never had)", async () => {
  const hostile = cfg({ KIORLY_FLAGS_HOLD_EXPIRED_OFF: "0", KIORLY_FLAGS_GATE_SATISFIED_MAX_STALE_MS: String(10 * 24 * HOUR) });
  assert.equal(hostile.expiredOffHold, "always"); assert.equal(hostile.gateSatisfiedMaxStaleMs, null);
  // behaviour, not only config: 30 h after the last contact a satisfied launch-locked flag is closed even though the environment asked for a 10 day extension
  const c = make(hostile, serving(snap(2, [entry(LOCKED, { class: "LAUNCH_LOCKED", launchLocked: true, gateSatisfied: true })]))); installFlagCache(c); await c.refresh();
  assert.equal(effectiveFlags(rows).has(LOCKED), true);
  clock += 30 * HOUR; assert.equal(c.state(), "EXPIRED"); assert.equal(effectiveFlags(rows).has(LOCKED), false); assert.equal(effectiveFlags(rows).has(ORDINARY), true);
  // an OFF whose expiresAt passed is not lifted on this clock even with KIORLY_FLAGS_HOLD_EXPIRED_OFF=0 (the shared evaluator path)
  const off = make(hostile, serving(snap(3, [entry(ORDINARY, { values: { global: "OFF" }, expiresAt: new Date(clock - HOUR).toISOString() })]))); await off.refresh();
  assert.equal(off.consumer.evaluate(ORDINARY).enabled, false, "evaluate() keeps the OFF"); assert.equal(off.blocks(ORDINARY, false), true);
});

test("a lenient snapshot shape is kept: entries carrying only key and values are accepted (strict shape off, as before)", async () => {
  const c = make(cfg(), serving(snap(4, [{ key: ORDINARY, values: { global: "OFF" } }, { key: LOCKED, values: {} }]))); installFlagCache(c);
  assert.equal(await c.refresh(), true); assert.equal(c.blocks(ORDINARY, false), true);
  assert.equal(c.blocks(LOCKED, true), true, "no gate bit in the entry: a launch-locked flag is not satisfied");
  const bad = make(cfg(), serving({ ...snap(4, []), flags: [{ key: "x" }] })); assert.equal(await bad.refresh(), false);
});

// ---- changed behaviours of the shared module (D-RAD-*, additive or stricter), each pinned ------------------------------------------------------------------------------------

test("changed: a launch lock carried by the SNAPSHOT is honoured at EXPIRED even when the Dental manifest does not mark the key; FRESH and STALE are unchanged; only restricts", async () => {
  const c = make(cfg(), serving(snap(6, [entry(SNAP_ONLY_LOCKED, { class: "LAUNCH_LOCKED", launchLocked: true, gateSatisfied: true })]))); installFlagCache(c); await c.refresh();
  assert.equal(c.blocks(SNAP_ONLY_LOCKED, false), false, "FRESH, gate satisfied");
  clock += 2 * HOUR; assert.equal(c.state(), "STALE"); assert.equal(c.blocks(SNAP_ONLY_LOCKED, false), false, "STALE keeps serving");
  clock += 23 * HOUR; assert.equal(c.state(), "EXPIRED"); assert.equal(c.blocks(SNAP_ONLY_LOCKED, false), true, "EXPIRED holds a snapshot-locked key OFF");
  assert.equal(c.blocks("dental.unknown_to_snapshot", false), false, "a key the snapshot does not carry and the manifest does not lock is never blocked");
  assert.equal(c.blocks("dental.unknown_to_snapshot", true), true, "a manifest-locked key is held at EXPIRED (unchanged)");
});

test("changed: cold start holds the manifest's launch-locked flags OFF and nothing else (unchanged), and the facade hook answers false when nothing is installed", async () => {
  assert.equal(flagBlockedByControlPlane(LOCKED, true), false); assert.equal(activeFlagCache(), null);
  const c = make(); await c.load(); installFlagCache(c);
  assert.equal(flagBlockedByControlPlane(LOCKED, true), true); assert.equal(flagBlockedByControlPlane(ORDINARY, false), false); assert.equal(activeFlagCache(), c);
});

test("added: break-glass KIORLY_FLAGS_LOCAL_OFF closes the named flags at once, narrows only, and never opens anything", async () => {
  const c = make(cfg({ KIORLY_FLAGS_LOCAL_OFF: `${ORDINARY}, bad token!, ${SNAP_ONLY_LOCKED}` }), serving(snap(2, [entry(ORDINARY), entry("dental.other")]))); installFlagCache(c); await c.refresh();
  assert.equal(c.blocks(ORDINARY, false), true); assert.equal(c.blocks("dental.other", false), false); assert.equal(effectiveFlags(rows).has(ORDINARY), false);
  assert.equal(effectiveFlags([{ key: ORDINARY, enabled: false }]).has(ORDINARY), false, "a row that is off stays off: the list opens nothing");
  assert.equal(cfg().localOff.size, 0, "unset = empty");
});

test("added: meta() carries the old keys (state, version, ageSeconds, counters, lastError) plus the shared superset, PHI-free", async () => {
  const c = make(cfg(), serving(snap(9, [entry(ORDINARY)]))); await c.refresh(); const m = c.meta();
  for (const k of ["state", "version", "ageSeconds", "maxStaleSeconds", "refreshOk", "refreshFailed", "consecutiveFailures", "breakerOpen", "servedStaleReads", "rejectedRollback", "lastError"]) assert.ok(k in m, `meta().${k}`);
  assert.equal(m.state, "FRESH"); assert.equal(m.cacheState, "FRESH"); assert.equal(m.version, 9); assert.equal(m.maxStaleSeconds, 24 * 3600);
  for (const k of ["rejectedSignature", "restored", "restoreRejected", "persistFailed", "refreshNotModified"]) assert.ok(k in m, `meta().${k}`);
  assert.doesNotMatch(JSON.stringify(m), new RegExp(SECRET));
});

test("an unsigned or wrongly signed snapshot is refused and counted; the last good copy keeps serving", async () => {
  let body: unknown = snap(2, [entry(ORDINARY, { values: { global: "OFF" } })]);
  const c = make(cfg(), (async () => json(body)) as unknown as typeof fetch); installFlagCache(c); assert.equal(await c.refresh(), true);
  body = snap(3, [entry(ORDINARY)], "some-other-secret"); assert.equal(await c.refresh(), false); assert.match(c.meta().lastError ?? "", /signature/);
  body = { ...snap(3, [entry(ORDINARY)]), signature: "" }; assert.equal(await c.refresh(), false); assert.ok(c.meta().rejectedSignature >= 2);
  assert.equal(c.meta().version, 2); assert.equal(c.blocks(ORDINARY, false), true, "the OFF of the last good copy still holds");
});
