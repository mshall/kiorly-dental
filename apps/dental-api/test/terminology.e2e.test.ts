import { LICENCE_CODE_KIORLY_CURATED, REFERENCE_FEED_CONTRACT } from "../src/contract-wire.ts";
// E20 procedure terminology on the shared engine (@kiorly/engines terminology) fed by the Kiorly reference catalogue DENTAL_PROCEDURE_CURATED (contracts
// 1.70.0): the signed feed is pulled into a read-only mirror (bad signature or invalid code = nothing applied), the curated list shows "being licensed"
// while empty, and look-ups go through the engine for Dental's working codes (KD) and the curated codes (KXD).
import test, { after, before } from "node:test";
import assert from "node:assert/strict";
import { signReferenceFeedPage } from "@kiorly/contracts";
import { buildSite, createWorld, ok, who } from "./helpers.ts";
import type { Site, World } from "./helpers.ts";

// test-only value, built at runtime so no key-shaped literal enters the history
const SECRET = ["synthetic", "reference", "feed", "secret", "0123456789"].join("-");
 let items: unknown[] = []; let tamper = false; let snapshotSeq = 0;
const feed: typeof fetch = async (input) => {
  const url = new URL(String(input)); const since = Number(url.searchParams.get("since") ?? 0);
  const page = signReferenceFeedPage(SECRET, { contract: REFERENCE_FEED_CONTRACT, kind: "DENTAL_PROCEDURE_CURATED", since, snapshotSeq, items: items.filter((i: any) => i.snapshotSeq > since) as never, nextAfter: null, generatedAt: new Date().toISOString(),
    catalogue: { kind: "DENTAL_PROCEDURE_CURATED", name: "Dental procedures (Kiorly curated)", nameAr: "إجراءات الأسنان", licenceCode: LICENCE_CODE_KIORLY_CURATED, attributionText: "Kiorly curated list", exportAllowed: false, snapshotSeq, itemCount: items.length, asOf: "2026-12-04", sourceName: "Kiorly", sourceVersion: "1" } as never });
  return new Response(JSON.stringify(tamper ? { ...page, items: [] } : page), { status: 200, headers: { "content-type": "application/json" } });
};
const item = (code: string, en: string, ar: string, seq: number) => ({ itemKey: code, version: 1, status: "ACTIVE", code, nameEn: en, nameAr: ar, snapshotSeq: seq, effectiveFrom: "2026-12-04", source: { name: "Kiorly", asOf: "2026-12-04", licenceCode: LICENCE_CODE_KIORLY_CURATED, sourceVersion: "1" }, payload: { procedureCode: code, nameEn: en, nameAr: ar, category: "RESTORATIVE", toothScope: "SURFACE", surfacesRequired: true } });
let w: World; let S: Site;
before(async () => { w = await createWorld({ referenceFeed: { baseUrl: "https://kiorly.example.test/api/v1/reference/v1", key: "kiorly-dental-ref", secret: SECRET }, referenceFetch: feed }); S = await buildSite(w, { label: "term" }); });
after(async () => { await w.close(); });

test("empty curated list: 'being licensed'; Dental's working codes are still found through the engine", async () => {
  const r = ok(await w.call(who.viewer(S.orgId), "GET", "/v1/procedures/terminology?q=examination"));
  assert.equal(r.curated.state, "BEING_LICENSED"); assert.ok(r.results.some((x: any) => x.system === "KD" && x.code === "KD-EXAM"));
  assert.equal(ok(await w.call(who.viewer(S.orgId), "GET", "/v1/procedures/lookup?system=KD&code=KD-EXAM")).found, true);
});

test("the signed snapshot fills the mirror; a bad signature or an invalid code applies nothing; only platform admins trigger a sync", async () => {
  const K = who.kiorly(S.orgId);
  assert.equal((await w.call(who.admin(S.orgId), "POST", "/v1/reference/sync", {})).status, 403);
  items = [item("KXD-0001", "Composite filling, one surface", "حشو تجميلي، سطح واحد", 1)]; snapshotSeq = 1;
  tamper = true; const bad = ok(await w.call(K, "POST", "/v1/reference/sync", {})); assert.equal(bad.status, "failed"); assert.match(bad.error, /signature/); tamper = false;
  items = [item("D2391", "CDT code smuggled in", "x", 1)]; const cdt = ok(await w.call(K, "POST", "/v1/reference/sync", {})); assert.equal(cdt.status, "failed"); assert.match(cdt.error, /invalid curated code/);
  assert.equal(ok(await w.call(who.viewer(S.orgId), "GET", "/v1/procedures/terminology?q=composite&system=KXD")).curated.state, "BEING_LICENSED", "nothing partial was applied");
  items = [item("KXD-0001", "Composite filling, one surface", "حشو تجميلي، سطح واحد", 1)];
  const good = ok(await w.call(K, "POST", "/v1/reference/sync", {})); assert.deepEqual([good.status, good.fetched, good.snapshotSeq], ["updated", 1, 1]);
  const r = ok(await w.call(who.viewer(S.orgId), "GET", "/v1/procedures/terminology?q=composite&system=KXD")); assert.equal(r.curated.state, "AVAILABLE");
  assert.deepEqual(r.results.map((x: any) => x.code), ["KXD-0001"]);
  const ar = ok(await w.call(who.viewer(S.orgId), "GET", `/v1/procedures/terminology?q=${encodeURIComponent("حشو")}&system=KXD&lang=ar`)); assert.equal(ar.results[0]?.name, "حشو تجميلي، سطح واحد");
  assert.equal(ok(await w.call(K, "POST", "/v1/reference/sync", {})).status, "unchanged", "nothing newer than the held sequence");
});
