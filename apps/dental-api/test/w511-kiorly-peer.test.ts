// W511 D1 (Dental): in production with no Kiorly host configured, no caller resolves a loopback host and nothing is sent (same pattern as Pharmacy PR 108 and Lab PR 81).
import test, { after, before } from "node:test";
import assert from "node:assert/strict";
import { KIORLY_DEV_HOST, kiorlyMarketplaceBase } from "../src/kiorly-peer.ts";
import { marketplaceConfigured, marketplaceHost } from "../src/kiorly-connect.ts";
import { buildSite, createWorld, who } from "./helpers.ts";
import type { Site, World } from "./helpers.ts";

const prod = { KD_MODE: "production" };
test("host resolution: production with nothing configured is null (no loopback), blank values count as nothing", () => {
  assert.equal(kiorlyMarketplaceBase(prod), null);
  assert.equal(kiorlyMarketplaceBase({ ...prod, KIORLY_BASE_URL: "  ", KIORLY_API_URL: "", KIORLY_MARKETPLACE_BASE_URL: " " }), null);
  assert.equal(marketplaceHost(prod), null);
  assert.equal(marketplaceConfigured(prod), false);
});
test("host resolution: non-production keeps the developer host; blank names no longer produce an empty host", () => {
  assert.equal(kiorlyMarketplaceBase({}), KIORLY_DEV_HOST);
  assert.equal(kiorlyMarketplaceBase({ KD_MODE: "simulated" }), KIORLY_DEV_HOST);
  assert.equal(kiorlyMarketplaceBase({ KIORLY_BASE_URL: "" }), KIORLY_DEV_HOST);
});
test("host resolution: old names still work (trailing slash and /api/v1 stripped); the new name wins and alone is enough in production", () => {
  assert.equal(kiorlyMarketplaceBase({ ...prod, KIORLY_BASE_URL: "https://base.example/" }), "https://base.example");
  assert.equal(kiorlyMarketplaceBase({ ...prod, KIORLY_API_URL: "https://api.example/api/v1" }), "https://api.example");
  assert.equal(kiorlyMarketplaceBase({ ...prod, KIORLY_BASE_URL: "https://base.example", KIORLY_API_URL: "https://api.example" }), "https://base.example");
  assert.equal(kiorlyMarketplaceBase({ ...prod, KIORLY_BASE_URL: "https://base.example", KIORLY_MARKETPLACE_BASE_URL: "https://mp.example/" }), "https://mp.example");
  assert.equal(marketplaceConfigured({ ...prod, KIORLY_MARKETPLACE_BASE_URL: "https://mp.example" }), true);
});

let w: World; let S: Site;
before(async () => { w = await createWorld(); S = await buildSite(w, { label: "w511" }); });
after(async () => { await w.close(); });
const KEYS = ["KD_MODE", "KIORLY_BASE_URL", "KIORLY_API_URL", "KIORLY_MARKETPLACE_BASE_URL", "INTEGRATION_KEK"] as const;
const realFetch = globalThis.fetch;
async function withEnv(set: Record<string, string | undefined>, f: (outbound: string[]) => Promise<void>) {
  const saved = Object.fromEntries(KEYS.map((k) => [k, process.env[k]]));
  const outbound: string[] = [];
  globalThis.fetch = (async (u: unknown, i?: RequestInit) => { const url = String(u); if (!url.startsWith(w.base)) { outbound.push(url); throw new Error("network must not be reached"); } return realFetch(url, i); }) as typeof fetch;
  try { for (const k of KEYS) { const v = set[k]; if (v === undefined) delete process.env[k]; else process.env[k] = v; } await f(outbound); }
  finally { globalThis.fetch = realFetch; for (const k of KEYS) { if (saved[k] === undefined) delete process.env[k]; else process.env[k] = saved[k]; } }
}
async function post(key: string) {
  const r = await fetch(`${w.base}/v1/kiorly-connect/request`, { method: "POST", headers: { "content-type": "application/json", authorization: `Bearer ${w.tokens.sign(who.admin(S.orgId), 60)}`, "idempotency-key": key }, body: JSON.stringify({ enrolmentCode: "x" }) });
  return { status: r.status, body: (await r.json()) as { code?: string } };
}
const KEK = "w511-test-integration-kek-0123456789abcdef";
test("wiring: production, no Kiorly host: the connection request is a typed refusal and nothing leaves the process (no loopback call)", async () => {
  await withEnv({ KD_MODE: "production", INTEGRATION_KEK: KEK }, async (out) => {
    const r = await post("w511-req-a-0001"); assert.equal(r.status, 409, JSON.stringify(r.body)); assert.equal(r.body.code, "KIORLY_NOT_CONFIGURED");
    assert.deepEqual(out, []);
  });
});
test("wiring: the new Marketplace name alone is enough in production (the guard lets the request through)", async () => {
  await withEnv({ KD_MODE: "production", INTEGRATION_KEK: KEK, KIORLY_MARKETPLACE_BASE_URL: "https://mp.example" }, async () => {
    const r = await post("w511-req-b-0001"); assert.notEqual(r.body.code, "KIORLY_NOT_CONFIGURED", JSON.stringify(r.body));
  });
});
