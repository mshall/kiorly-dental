// Branded public page for Dental (flag dental.passport_portal, launch-locked OFF), through the real HTTP API on a throwaway PostgreSQL. Synthetic practices only.
import test, { after, before } from "node:test";
import assert from "node:assert/strict";
import { ALL_FLAGS, buildSite, createWorld, ok, who } from "./helpers.ts";
import type { Site, World } from "./helpers.ts";

const BASE = "https://dental.test.example";
let w: World; let A: Site; let B: Site;
const PORTAL = [...ALL_FLAGS, "dental.passport_portal"];
const profile = (o: Record<string, unknown> = {}) => ({ slug: "smile-test", displayName: "Smile Test Dental", primaryColor: "#0F4C81", hours: "Sat-Thu 10:00-18:00", directions: "Second floor, synthetic building", publicContact: "+20 100 000 0000", services: [{ name: "Check-up", priceMinor: 25000, currency: "EGP" }, { name: "Whitening", priceMinor: null, currency: "EGP" }], ...o });
const get = async (path: string, headers: Record<string, string> = {}) => { const r = await fetch(w.base + path, { headers }); return { status: r.status, headers: r.headers, text: await r.text() }; };
const setFlag = (org: string, key: string, enabled: boolean, evidence: string | null = "TEST-GATE") => w.db.system((c) => c.query("insert into flag_state(org_id,key,enabled,gate_evidence,updated_by) values($1,$2,$3,$4,'test') on conflict (org_id,key) do update set enabled=$3, gate_evidence=$4", [org, key, enabled, evidence]));

before(async () => {
  w = await createWorld({ publicBaseUrl: BASE }, () => ({ publicBaseUrl: BASE }));
  A = await buildSite(w, { flags: PORTAL, label: "ppa" }); B = await buildSite(w, { flags: PORTAL, label: "ppb" });
});
after(async () => { await w.close(); });

test("flag OFF (the default): staff routes answer 403 FEATURE_DISABLED, the public page is the one 404", async () => {
  const off = await buildSite(w, { label: "ppoff" }); // dental.passport_portal never set
  assert.equal((await w.call(who.admin(off.orgId), "GET", "/v1/passport-portal/portal")).body.code, "FEATURE_DISABLED");
  const put = await w.call(who.admin(off.orgId), "PUT", "/v1/passport-portal/portal", profile({ slug: "off-practice" })); assert.equal(put.status, 403); assert.equal(put.body.code, "FEATURE_DISABLED");
  assert.equal((await w.db.system((c) => c.query("select 1 from passport_portal_profiles where org_id=$1", [off.orgId]))).rowCount, 0);
  const unknown = await get("/p/never-existed"); assert.equal(unknown.status, 404); assert.equal((await get("/p/off-practice")).text, unknown.text);
});
test("the flag is launch-locked: a practice cannot switch it on, a Kiorly admin needs gate evidence", async () => {
  const s = await buildSite(w, { label: "pplock" });
  assert.equal((await w.call(who.admin(s.orgId), "PUT", `/v1/admin/organizations/${s.orgId}/flags`, { flags: { "dental.passport_portal": true }, gateEvidence: { "dental.passport_portal": "X" } })).body.code, "GATE_RECORDER_REQUIRED");
  assert.equal((await w.call(who.kiorly(s.orgId), "PUT", `/v1/admin/organizations/${s.orgId}/flags`, { flags: { "dental.passport_portal": true } })).body.code, "GATE_EVIDENCE_REQUIRED");
});

test("first save is a DRAFT; a draft, an unknown slug and a published page of another state share one 404 (JSON and HTML)", async () => {
  const adm = who.admin(A.orgId);
  const saved = ok(await w.call(adm, "PUT", "/v1/passport-portal/portal", profile())); assert.equal(saved.status, "DRAFT"); assert.equal(saved.poweredBy, true);
  const staff = ok(await w.call(adm, "GET", "/v1/passport-portal/portal")); assert.equal(staff.portal.slug, "smile-test"); assert.equal(staff.portal.status, "DRAFT");
  const unknown = await get("/v1/public/portal/nobody-here"); const draft = await get("/v1/public/portal/smile-test");
  assert.equal(draft.status, 404); assert.equal(draft.text, unknown.text); assert.equal(draft.headers.get("x-robots-tag"), "noindex, nofollow"); assert.equal(draft.headers.get("cache-control"), "no-store");
  const uh = await get("/p/nobody-here"), dh = await get("/p/smile-test"); assert.equal(dh.status, 404); assert.equal(dh.text, uh.text); assert.ok(dh.text.includes('content="noindex,nofollow"')); assert.equal(dh.headers.get("x-robots-tag"), "noindex, nofollow");
  assert.equal(dh.headers.get("content-security-policy"), uh.headers.get("content-security-policy")); assert.equal(dh.text.includes("Smile Test"), false);
});

test("validation: slug rules, taken slug, colour, logo, origins, services, publish needs a service", async () => {
  const adm = who.admin(A.orgId); const bad = async (o: Record<string, unknown>, status: number, code: string) => { const r = await w.call(adm, "PUT", "/v1/passport-portal/portal", profile(o)); assert.equal(r.status, status, JSON.stringify(r.body)); assert.equal(r.body.code, code); };
  await bad({ slug: "ab" }, 400, "PORTAL_SLUG_INVALID"); await bad({ slug: "admin" }, 400, "PORTAL_SLUG_INVALID"); await bad({ slug: "a--b" }, 400, "PORTAL_SLUG_INVALID"); await bad({ slug: "Bad_Slug" }, 400, "PORTAL_SLUG_INVALID");
  await bad({ primaryColor: "red" }, 400, "PORTAL_COLOR_INVALID"); await bad({ logoAssetPath: "//evil.test/x.png" }, 400, "PORTAL_LOGO_INVALID"); await bad({ logoAssetPath: "https://evil.test/x.png" }, 400, "PORTAL_LOGO_INVALID");
  await bad({ allowedWidgetOrigins: ["http://x.test"] }, 400, "PORTAL_ORIGIN_INVALID"); await bad({ allowedWidgetOrigins: ["https://x.test/path"] }, 400, "PORTAL_ORIGIN_INVALID");
  await bad({ services: [{ name: "X", priceMinor: 1.5, currency: "EGP" }] }, 400, "PORTAL_SERVICES_INVALID"); await bad({ displayName: "" }, 400, "BAD_REQUEST");
  const other = await w.call(who.admin(B.orgId), "PUT", "/v1/passport-portal/portal", profile()); assert.equal(other.status, 409); assert.equal(other.body.code, "PORTAL_SLUG_TAKEN");
  const empty = ok(await w.call(who.admin(B.orgId), "PUT", "/v1/passport-portal/portal", profile({ slug: "second-practice", services: [] })));
  assert.equal(empty.status, "DRAFT"); const pub = await w.call(who.admin(B.orgId), "POST", "/v1/passport-portal/portal/publish"); assert.equal(pub.status, 409); assert.equal(pub.body.code, "PORTAL_NOT_READY");
});

test("roles and tenants: a viewer cannot edit; the other practice never sees this draft", async () => {
  assert.equal((await w.call(who.viewer(A.orgId), "PUT", "/v1/passport-portal/portal", profile())).body.code, "FORBIDDEN");
  assert.equal((await w.call(who.viewer(A.orgId), "POST", "/v1/passport-portal/portal/publish")).status, 403);
  assert.equal((await w.call(undefined, "GET", "/v1/passport-portal/portal")).status, 401);
  assert.equal((await w.call(who.admin(B.orgId), "GET", "/v1/passport-portal/portal")).body.portal.slug, "second-practice");
  assert.equal((await w.call(who.admin(B.orgId), "PUT", "/v1/passport-portal/portal", { ...profile({ slug: "second-practice" }), orgId: A.orgId })).body.id, B.orgId);
  assert.equal((await w.call(who.admin(A.orgId), "GET", "/v1/passport-portal/portal")).body.portal.slug, "smile-test");
});

test("publish: the page appears with the allow-listed projection, indexable, four locales, RTL, safe markup, strict CSP, no personal data in the URL", async () => {
  const adm = who.admin(A.orgId);
  ok(await w.call(adm, "PUT", "/v1/passport-portal/portal", profile({ displayName: `Smile <b>Test</b> & Co`, directions: `Floor 2 <script>alert(1)</script>` })));
  assert.equal(ok(await w.call(adm, "POST", "/v1/passport-portal/portal/publish")).status, "PUBLISHED");
  const j = await get("/v1/public/portal/smile-test"); assert.equal(j.status, 200); assert.equal(j.headers.get("x-robots-tag"), "index, follow");
  const body = JSON.parse(j.text); assert.deepEqual(Object.keys(body).sort(), ["brand", "contact", "directions", "displayName", "hours", "services", "slug"]); assert.equal(j.text.includes(A.orgId), false);
  assert.deepEqual(body.services[0], { name: "Check-up", price: { minor: 25000, currency: "EGP" } }); assert.equal(body.services[1].price, null);
  assert.equal((await get("/v1/public/portal/SMILE-TEST")).status, 200);
  const h = await get("/p/smile-test", { "accept-language": "fr-FR,fr;q=0.9" }); assert.equal(h.status, 200);
  assert.ok(h.text.includes('<html lang="fr" dir="ltr">')); assert.ok(h.text.includes("Horaires d&#39;ouverture")); assert.ok(h.text.includes('content="index,follow"')); assert.ok(h.text.includes("tel:+201000000000")); assert.ok(h.text.includes("<svg")); assert.ok(h.text.includes("Check-up"));
  assert.equal(h.text.includes("<script>alert"), false); assert.equal(h.text.includes("<b>Test</b>"), false); assert.equal(h.text.includes(A.orgId), false);
  assert.ok(h.headers.get("content-security-policy")!.includes("script-src 'self'")); assert.equal(h.headers.get("x-content-type-options"), "nosniff"); assert.equal(h.headers.get("referrer-policy"), "no-referrer");
  const ar = await get("/p/smile-test?l=ar"); assert.ok(ar.text.includes('<html lang="ar" dir="rtl">')); assert.ok(ar.text.includes("الخدمات"));
  const es = await get("/p/smile-test?l=es"); assert.ok(es.text.includes("Servicios")); assert.ok((await get("/p/smile-test?l=en")).text.includes("Opening hours"));
  const hi = await get("/p/smile-test?l=en"); assert.ok(hi.text.includes("Powered by Kiorly"));
  // the static assets the page needs are served by the same origin
  assert.equal((await get("/app/portal.css")).status, 200); const js = await get("/app/js/portal-print.js"); assert.equal(js.status, 200); assert.ok(js.text.includes("pp-print"));
});

test("staff QR: slug and a source label only, print-ready SVG", async () => {
  const q = ok(await w.call(who.admin(A.orgId), "GET", "/v1/passport-portal/portal/qr?source=poster"));
  assert.equal(q.url, `${BASE}/p/smile-test?s=poster`); assert.ok(q.svg.startsWith("<svg")); assert.equal(new URL(q.url).searchParams.size, 1);
  assert.equal((await w.call(who.admin(A.orgId), "GET", "/v1/passport-portal/portal/qr?source=patient-name")).body.code, "BAD_REQUEST");
  const page = await get("/p/smile-test"); assert.ok(page.text.includes('aria-label="Scan to open this page"'));
});

test("withdraw: unpublish returns the same 404; an edit to a published page keeps it published", async () => {
  const adm = who.admin(A.orgId);
  assert.equal(ok(await w.call(adm, "PUT", "/v1/passport-portal/portal", profile({ displayName: "Smile Test Dental" }))).status, "PUBLISHED");
  assert.equal((await get("/p/smile-test")).status, 200);
  assert.equal(ok(await w.call(adm, "POST", "/v1/passport-portal/portal/unpublish")).status, "UNPUBLISHED");
  const gone = await get("/p/smile-test"); assert.equal(gone.status, 404); assert.equal(gone.text, (await get("/p/zzz-nothing")).text);
  assert.equal((await get("/v1/public/portal/smile-test")).status, 404);
  ok(await w.call(adm, "POST", "/v1/passport-portal/portal/publish")); assert.equal((await get("/p/smile-test")).status, 200);
});

test("flag switched OFF after publishing, or the practice not activated (GDN1): the same 404", async () => {
  const ref = (await get("/p/zzz-nothing")).text;
  await setFlag(A.orgId, "dental.passport_portal", false); const off = await get("/p/smile-test"); assert.equal(off.status, 404); assert.equal(off.text, ref); assert.equal((await get("/v1/public/portal/smile-test")).status, 404);
  assert.equal((await w.call(who.admin(A.orgId), "PUT", "/v1/passport-portal/portal", profile())).body.code, "FEATURE_DISABLED");
  await setFlag(A.orgId, "dental.passport_portal", true);
  assert.equal((await get("/p/smile-test")).status, 200);
  await setFlag(A.orgId, "dental.enabled", true, null); // activation (GDN1) evidence removed: the practice is pending review again
  const pending = await get("/p/smile-test"); assert.equal(pending.status, 404); assert.equal(pending.text, ref);
  await setFlag(A.orgId, "dental.enabled", true, "TEST-GATE"); assert.equal((await get("/p/smile-test")).status, 200);
});

test("safety rails: the portal never gates clinical work, and the migration is additive", async () => {
  const r = await w.db.system((c) => c.query("select column_name from information_schema.columns where table_name='passport_portal_profiles' order by ordinal_position"));
  assert.ok(r.rows.some((x) => x.column_name === "status")); assert.equal((await w.db.system((c) => c.query("select count(*)::int n from schema_migrations where name='022_passport_portal.sql'"))).rows[0].n, 1);
  const rls = await w.db.system((c) => c.query("select relrowsecurity from pg_class where relname='passport_portal_profiles'")); assert.equal(rls.rows[0].relrowsecurity, true);
  const rt = (w.server as unknown as { routeTable: { method: string; path: string; auth: boolean }[] }).routeTable;
  assert.deepEqual(rt.filter((x) => x.path.includes("passport-portal") || x.path === "/p/:slug" || x.path.includes("/public/portal")).filter((x) => !x.auth).map((x) => x.path).sort(), ["/p/:slug", "/v1/public/portal/:slug"]);
});
