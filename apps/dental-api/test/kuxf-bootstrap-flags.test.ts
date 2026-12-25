import test, { after, afterEach, before, beforeEach } from "node:test";
import assert from "node:assert/strict";
import { mkdtempSync, rmSync } from "node:fs";
import { join } from "node:path";
import { tmpdir } from "node:os";
import { signSnapshot } from "@kiorly/contracts";
import { buildSite, createWorld, ok, who } from "./helpers.ts";
import type { Site, World } from "./helpers.ts";
import { FlagSnapshotCache, flagCacheConfig, installFlagCache } from "../src/flag-snapshot-cache.ts";

/**
 * W436 (follow-up of W404): the Dental staff bootstrap `flags` map carries the KUXF kill switches the staff app reads (`kuxf.deep_links`, `kuxf.barcode`,
 * `kuxf.offline`; class Module, default ON, no lock, no gate). The app treats an absent key as ON and only an explicit false as OFF, and this map lists
 * only flags that are ON, so a switched-off key has to be written as false. Real Postgres, synthetic data.
 */
const KUXF = ["kuxf.deep_links", "kuxf.barcode", "kuxf.offline", "kuxf.wallet", "kuxf.nfc"] as const;
const SECRET = "test-flags-secret-0123456789";
let w: World; let S: Site; let S2: Site; let dir = ""; const clock = 1_800_000_000_000;
before(async () => { w = await createWorld(); S = await buildSite(w, { label: "kx1" }); S2 = await buildSite(w, { label: "kx2" }); });
after(async () => { await w.close(); });
beforeEach(() => { dir = mkdtempSync(join(tmpdir(), "kd-kuxf-")); installFlagCache(null); });
afterEach(() => { installFlagCache(null); rmSync(dir, { recursive: true, force: true }); });

const boot = async (site: Site) => ok(await w.call(who.assistant(site.orgId), "GET", "/v1/mobile/bootstrap")) as { flags: Record<string, boolean> } & Record<string, unknown>;
const setFlag = async (site: Site, key: string, enabled: boolean) => ok(await w.call(who.kiorly(site.orgId), "PUT", `/v1/admin/organizations/${site.orgId}/flags`, { flags: { [key]: enabled } }));
const strip = (b: Record<string, unknown>) => { const { flags: _f, serverTime: _s, ...rest } = b; return rest; };
const kuxfOf = (f: Record<string, boolean>) => Object.fromEntries(KUXF.map((k) => [k, f[k]]));
const ALL_ON = { "kuxf.deep_links": true, "kuxf.barcode": true, "kuxf.offline": true, "kuxf.wallet": true, "kuxf.nfc": true };
async function installSnapshot(flags: { key: string; off?: boolean }[]) {
  const body = { product: "kiorly-dental", version: 1, generatedAt: "2026-12-19T10:00:00.000Z", flags: flags.map((f) => ({ key: f.key, class: "MODULE", scopes: ["GLOBAL", "MARKET", "ORG"], dependsOn: [], launchLocked: false, gateSatisfied: false, values: f.off ? { global: "OFF" } : {} })) };
  const fetchImpl = (async () => new Response(JSON.stringify({ ...body, signature: signSnapshot(SECRET, body) }), { status: 200 })) as unknown as typeof fetch;
  const cfg = flagCacheConfig({ KIORLY_CONTROL_PLANE_URL: "http://cp.test", KIORLY_FLAGS_PRODUCT_KEY: "ff_dental_test", KIORLY_FLAGS_SECRET: SECRET, KIORLY_FLAGS_CACHE_PATH: join(dir, "cache.json") }, "kiorly-dental")!;
  const c = new FlagSnapshotCache(cfg, { now: () => clock, log: () => {}, fetch: fetchImpl });
  installFlagCache(c); assert.equal(await c.refresh(), true);
}

test("every kuxf key is present and true by default, the other flags keep their meaning, and nothing but the kill switches is added", async () => {
  const b = await boot(S);
  assert.deepEqual(kuxfOf(b.flags), ALL_ON);
  assert.equal(b.flags["dental.enabled"], true);
  assert.deepEqual(Object.keys(b.flags).filter((k) => k.startsWith("kuxf.")).sort(), [...KUXF].sort());
  assert.ok(Object.keys(b.flags).every((k) => b.flags[k] === true), "every listed key is true");
});

test("an organisation override of one key turns only that key false, only for that organisation; the other flags and modules are unchanged; restoring it brings true back", async () => {
  const before = await boot(S); const otherBefore = await boot(S2);
  await setFlag(S, "kuxf.barcode", false);
  const off = await boot(S);
  assert.deepEqual(kuxfOf(off.flags), { ...ALL_ON, "kuxf.barcode": false });
  assert.deepEqual({ ...off.flags, "kuxf.barcode": true }, before.flags, "nothing else changed in the map");
  assert.deepEqual(strip(off), strip(before), "modules, entitlement and permissions unchanged");
  assert.deepEqual((await boot(S2)).flags, otherBefore.flags, "another organisation is unaffected");
  await setFlag(S, "kuxf.barcode", true);
  assert.deepEqual((await boot(S)).flags, before.flags);
});

test("the flag admin accepts the kuxf keys, still refuses unknown keys, and a kuxf key never needs gate evidence", async () => {
  for (const k of KUXF) await setFlag(S2, k, false);
  assert.deepEqual(kuxfOf((await boot(S2)).flags), { "kuxf.deep_links": false, "kuxf.barcode": false, "kuxf.offline": false, "kuxf.wallet": false, "kuxf.nfc": false });
  const r = await w.call(who.kiorly(S2.orgId), "PUT", `/v1/admin/organizations/${S2.orgId}/flags`, { flags: { "kuxf.unknown_key": false } });
  assert.deepEqual([r.status, (r.body as { code?: string }).code], [422, "UNKNOWN_FLAG"], "an unknown key is refused");
  const nb = await w.call(who.kiorly(S2.orgId), "PUT", `/v1/admin/organizations/${S2.orgId}/flags`, { flags: { "kuxf.barcode": "no" } });
  assert.equal(nb.status, 400, "a non-boolean value is refused, not stored");
  for (const k of KUXF) await setFlag(S2, k, true);
  assert.deepEqual(kuxfOf((await boot(S2)).flags), ALL_ON);
});

test("a global OFF in the control-plane snapshot turns each key false for every organisation, and only that key", async () => {
  const base0 = (await boot(S)).flags;
  for (const k of KUXF) {
    await installSnapshot(KUXF.map((key) => ({ key, off: key === k })));
    for (const site of [S, S2]) {
      const f = (await boot(site)).flags;
      assert.equal(f[k], false, `${k} off`);
      assert.deepEqual({ ...f, [k]: true }, base0, `${k}: nothing else changed`);
    }
    installFlagCache(null);
  }
  assert.deepEqual((await boot(S)).flags, base0, "cache removed: back to the default");
});

test("a snapshot that does not list the keys at all (control plane on an older catalogue) leaves them ON", async () => {
  await installSnapshot([{ key: "dental.lab_work_orders" }]);
  assert.deepEqual(kuxfOf((await boot(S)).flags), ALL_ON);
});

test("a switched-off key never changes the entitlement, the modules, the activation or the permissions", async () => {
  const before = await boot(S2);
  for (const k of KUXF) await setFlag(S2, k, false);
  const off = await boot(S2);
  for (const k of KUXF) await setFlag(S2, k, true);
  assert.deepEqual(strip(off), strip(before));
});
