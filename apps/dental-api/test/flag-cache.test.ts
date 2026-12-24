import { test, beforeEach, afterEach } from "node:test";
import assert from "node:assert/strict";
import { mkdtempSync, writeFileSync, existsSync, readFileSync, rmSync } from "node:fs";
import { join } from "node:path";
import { tmpdir } from "node:os";
import { signSnapshot, CONTROL_PLANE_PRODUCT_KEY_HEADER } from "@kiorly/contracts";
import { effectiveFlags } from "../src/core.ts";
import { FlagSnapshotCache, flagCacheConfig, installFlagCache } from "../src/flag-snapshot-cache.ts";

// Stage 1 of the marketplace/provider separation: last-known-good flag cache, including the control-plane-down drill. Offline: fake fetch, temp files, synthetic data.
const SECRET = "test-flags-secret-0123456789";
const LOCKED = "dental.marketplace"; const ORDINARY = "dental.lab_work_orders";
const HOUR = 3_600_000;
let dir = ""; let clock = 1_800_000_000_000;
const rows = [{ key: LOCKED, enabled: true, gate_evidence: "GDN1-synthetic" }, { key: ORDINARY, enabled: true, gate_evidence: null }];

function snap(version: number, o: { gate?: boolean; globalOff?: string[] } = {}) {
  const base = { product: "kiorly-dental", version, generatedAt: "2026-12-19T10:00:00.000Z", flags: [
    { key: LOCKED, class: "LAUNCH_LOCKED", scopes: ["GLOBAL", "MARKET", "ORG"], dependsOn: [], launchLocked: true, gateSatisfied: o.gate ?? true, values: o.globalOff?.includes(LOCKED) ? { global: "OFF" } : {} },
    { key: ORDINARY, class: "MODULE", scopes: ["GLOBAL"], dependsOn: [], launchLocked: false, gateSatisfied: true, values: o.globalOff?.includes(ORDINARY) ? { global: "OFF" } : {} },
  ] };
  return { ...base, signature: signSnapshot(SECRET, base) };
}
const cfg = (over: Record<string, string> = {}) => flagCacheConfig({ KIORLY_CONTROL_PLANE_URL: "http://cp.test", KIORLY_FLAGS_PRODUCT_KEY: "ff_dental_test", KIORLY_FLAGS_SECRET: SECRET, KIORLY_FLAGS_CACHE_PATH: join(dir, "cache.json"), ...over }, "kiorly-dental")!;
const make = (c = cfg(), f?: typeof fetch) => new FlagSnapshotCache(c, { now: () => clock, log: () => {}, ...(f ? { fetch: f } : {}) });
const on = (k: string) => effectiveFlags(rows).has(k);
const json = (b: unknown, status = 200, h: Record<string, string> = {}) => new Response(JSON.stringify(b), { status, headers: h });

beforeEach(() => { dir = mkdtempSync(join(tmpdir(), "kd-flagcache-")); installFlagCache(null); });
afterEach(() => { installFlagCache(null); rmSync(dir, { recursive: true, force: true }); });

test("standalone (no control plane configured): no cache installed, flag evaluation is unchanged", () => {
  assert.equal(flagCacheConfig({}, "kiorly-dental"), null);
  assert.equal(flagCacheConfig({ KIORLY_FLAGS_URL: "http://origin.test" }, "kiorly-dental"), null, "KIORLY_FLAGS_URL (reference feed origin) alone does not switch the cache on");
  assert.equal(on(LOCKED), true); assert.equal(on(ORDINARY), true);
  assert.throws(() => flagCacheConfig({ KIORLY_CONTROL_PLANE_URL: "http://cp.test" }, "kiorly-dental"), /PRODUCT_KEY/);
});

test("cold start with no snapshot and no cache: launch-locked flags stay OFF, ordinary flags follow their rows (never fail open)", async () => {
  const c = make(); await c.load(); installFlagCache(c);
  assert.equal(c.state(), "COLD");
  assert.equal(on(LOCKED), false);
  assert.equal(on(ORDINARY), true, "an ordinary flag keeps its row value while cold");
});

test("control-plane-down drill: fetch, persist, restart, serve from the cache, expire launch-locked at the bound, recover", async () => {
  let down = false; let calls = 0; const seen: Record<string, string>[] = [];
  const fetchImpl = (async (_u: string, init: { headers: Record<string, string> }) => { calls++; seen.push(init.headers); if (down) throw new Error("ECONNREFUSED"); return json(snap(7), 200, { etag: '"v7"' }); }) as unknown as typeof fetch;
  const a = make(cfg(), fetchImpl); installFlagCache(a);
  assert.equal(await a.refresh(), true);
  assert.ok(seen[0]![CONTROL_PLANE_PRODUCT_KEY_HEADER] && seen[0]!["X-Kiorly-Signature"], "signed with the product key");
  assert.equal(a.state(), "FRESH"); assert.equal(on(LOCKED), true);
  assert.ok(existsSync(join(dir, "cache.json")));

  // the process restarts while the control plane is down: the disk copy serves
  down = true; clock += 2 * HOUR;
  const b = make(cfg(), fetchImpl); await b.load(); installFlagCache(b);
  assert.equal(await b.refresh(), false);
  assert.equal(b.state(), "STALE"); assert.equal(b.meta().version, 7);
  assert.equal(on(LOCKED), true, "served from the cache while the control plane is down"); assert.equal(on(ORDINARY), true);
  assert.ok(b.meta().servedStaleReads > 0);

  // beyond the bound (24 h default): launch-locked OFF, ordinary flags keep their last values
  clock += 23 * HOUR;
  assert.equal(b.state(), "EXPIRED"); assert.equal(on(LOCKED), false); assert.equal(on(ORDINARY), true);
  // the bound is configurable: 0 = unbounded
  const unbounded = make(cfg({ KIORLY_FLAGS_MAX_STALE_MS: "0" }), fetchImpl); await unbounded.load(); installFlagCache(unbounded);
  assert.equal(unbounded.state(), "STALE"); assert.equal(on(LOCKED), true);

  // recovery
  down = false; installFlagCache(b);
  assert.equal(await b.refresh(), true); assert.equal(b.state(), "FRESH"); assert.equal(on(LOCKED), true); assert.equal(b.meta().consecutiveFailures, 0);
  assert.ok(calls >= 3);
});

test("the snapshot only restricts: global OFF and an unsatisfied gate turn flags off; it never turns a flag on that the rows keep off", async () => {
  const c = make(cfg(), (async () => json(snap(2, { gate: false }))) as unknown as typeof fetch); installFlagCache(c); await c.refresh();
  assert.equal(on(LOCKED), false, "gate not satisfied in the control plane");
  const d = make(cfg(), (async () => json(snap(3, { globalOff: [ORDINARY] }))) as unknown as typeof fetch); installFlagCache(d); await d.refresh();
  assert.equal(on(LOCKED), true); assert.equal(on(ORDINARY), false, "global OFF");
  assert.equal(effectiveFlags([{ key: ORDINARY, enabled: false }, { key: LOCKED, enabled: true, gate_evidence: "x" }]).has(ORDINARY), false, "a row that is off stays off");
});

test("a tampered or foreign cache file is ignored (cold) and a bad signature on the wire is rejected", async () => {
  const file = join(dir, "cache.json");
  writeFileSync(file, JSON.stringify({ schema: 1, fetchedAt: new Date(clock).toISOString(), etag: null, snapshot: { ...snap(5), version: 99 } }));
  const c = make(); await c.load(); assert.equal(c.state(), "COLD");
  const bad = make(cfg(), (async () => json({ ...snap(5), version: 6 })) as unknown as typeof fetch);
  assert.equal(await bad.refresh(), false); assert.match(bad.meta().lastError ?? "", /signature/);
  const other = make(cfg(), (async () => json({ ...snap(5), product: "kiorly-lab" })) as unknown as typeof fetch);
  assert.equal(await other.refresh(), false);
});

test("304 keeps the copy and confirms freshness; consecutive failures open the poll breaker", async () => {
  let mode: "200" | "304" | "down" = "200";
  const f = (async (_u: string, init: { headers: Record<string, string> }) => { if (mode === "down") throw new Error("timeout"); if (mode === "304") { assert.equal(Object.entries(init.headers).find(([k]) => k.toLowerCase() === "if-none-match")?.[1], '"v1"'); /* header names are case-insensitive; the shared consumer sends If-None-Match */ return new Response(null, { status: 304 }); } return json(snap(1), 200, { etag: '"v1"' }); }) as unknown as typeof fetch;
  const c = make(cfg(), f); await c.refresh(); mode = "304"; clock += 20 * 60_000; assert.equal(c.state(), "STALE");
  assert.equal(await c.refresh(), true); assert.equal(c.state(), "FRESH");
  mode = "down"; for (let i = 0; i < 3; i++) await c.refresh();
  assert.equal(c.meta().breakerOpen, true); assert.equal(c.meta().refreshFailed, 3);
  assert.ok(JSON.parse(readFileSync(join(dir, "cache.json"), "utf8")).snapshot.version === 1);
});
