// contracts 1.57.0 /vertical/v1 served by Dental through the KVF 1.5.0 router, over HTTP with the real marketplace HMAC: providers, services, slots,
// a hold confirmed into an appointment, forms due and filled from the app, plans with the estimate digest and remote acceptance; refusals as the contract says.
import test, { after, before } from "node:test";
import assert from "node:assert/strict";
import { signKiorlyRequest } from "@kiorly/contracts";
import { buildSite, createWorld, giveConsent, ok, who } from "./helpers.ts";
import type { Site, World } from "./helpers.ts";

const KEY = "kx_dental_vertical_test", SECRET = "synthetic-vertical-secret-0123456789";
let w: World; let S: Site; let T: Site;
before(async () => {
  w = await createWorld({ verticalClients: [{ clientKey: KEY, secret: SECRET }] });
  S = await buildSite(w, { kiorex: "CONNECTED", label: "vx" }); T = await buildSite(w, { kiorex: "DISCONNECTED", label: "vy" });
});
after(async () => { await w.close(); });
async function call(method: string, path: string, o: { body?: unknown; org?: string; key?: string; secret?: string; reuse?: Record<string, string> } = {}) {
  const raw = o.body === undefined ? undefined : JSON.stringify(o.body);
  const sig = o.reuse ?? signKiorlyRequest({ clientKey: o.key ?? KEY, clientSecret: o.secret ?? SECRET, method, path: `/vertical/v1${path.split("?")[0]}`, ...(raw ? { body: raw } : {}) }).headers;
  const r = await fetch(`${w.base}/vertical/v1${path}`, { method, headers: { "content-type": "application/json", ...sig, ...(o.org ? { "X-Kiorly-Org-Ref": o.org } : {}) }, ...(raw ? { body: raw } : {}) });
  return { status: r.status, body: await r.json() as any, headers: sig as Record<string, string> };
}

test("S01 providers, services and slots for a connected practice; unknown client, replayed nonce and an unconnected practice are refused", async () => {
  const pr = await call("GET", "/providers?product=DENTAL"); assert.equal(pr.status, 200, JSON.stringify(pr.body));
  assert.ok(pr.body.items.some((p: any) => p.orgRef === S.orgId && p.timezone === "Africa/Cairo")); assert.ok(!pr.body.items.some((p: any) => p.orgRef === T.orgId));
  assert.deepEqual((await call("GET", "/providers?product=RADIOLOGY")).body.items, []);
  assert.equal((await call("GET", "/providers", { key: "stranger", secret: "nope-nope-nope-nope" })).status, 401);
  const once = await call("GET", "/providers"); assert.equal((await call("GET", "/providers", { reuse: once.headers })).status, 401, "a replayed nonce is refused");
  const sv = await call("GET", "/services", { org: S.orgId }); assert.equal(sv.status, 200); const cons = sv.body.items.find((x: any) => x.serviceRef === "dental_consultation");
  assert.equal(cons.durationMinutes, 30); assert.equal(cons.nameAr, "استشارة أسنان"); assert.equal(cons.priceMinor, null);
  assert.equal((await call("GET", "/services", { org: T.orgId })).status, 403);
  assert.equal((await call("GET", "/services")).status, 400, "the organisation header is required");
  const sl = await call("GET", "/slots?serviceRef=dental_consultation&from=2027-02-11T07:00:00Z&to=2027-02-11T12:00:00Z", { org: S.orgId });
  assert.equal(sl.status, 200, JSON.stringify(sl.body)); assert.ok(sl.body.items.length > 3); assert.deepEqual(Object.keys(sl.body.items[0]).sort(), ["endsAt", "startsAt"]);
  assert.equal(new Set(sl.body.items.map((x: any) => x.startsAt)).size, sl.body.items.length, "one slot per time, whatever the chair");
});

test("S01 a hold from the app is confirmed into an appointment; the same slot cannot be held twice; release works", async () => {
  const sl = (await call("GET", "/slots?serviceRef=dental_cleaning&from=2027-02-11T13:00:00Z&to=2027-02-11T17:00:00Z", { org: S.orgId })).body.items[0];
  const body = (ref: string) => ({ holdRef: ref, product: "DENTAL", orgRef: S.orgId, serviceRef: "dental_cleaning", startsAt: sl.startsAt, endsAt: sl.endsAt, channel: "KIOREX_APP", patientRef: S.patient });
  const h = await call("POST", "/holds", { org: S.orgId, body: body("kx-h1") }); assert.equal(h.status, 201, JSON.stringify(h.body)); assert.equal(h.body.status, "HELD");
  const again = await call("POST", "/holds", { org: S.orgId, body: body("kx-h1") }); assert.equal(again.body.holdId, h.body.holdId, "a retried hold is the same hold");
  ok(await w.call(who.admin(S.orgId), "POST", "/v1/chairs", { chairId: "chair-x", branchId: "b1", label: "X" }), 200);
  const c = await call("POST", `/holds/${h.body.holdId}/confirm`, { org: S.orgId, body: {} }); assert.equal(c.status, 200, JSON.stringify(c.body)); assert.equal(c.body.status, "CONFIRMED"); assert.ok(c.body.bookingRef);
  assert.equal(ok(await w.call(who.viewer(S.orgId), "GET", `/v1/appointments/${c.body.bookingRef}`)).appointment.patientRef, S.patient);
  const h2 = await call("POST", "/holds", { org: S.orgId, body: { ...body("kx-h2"), patientRef: undefined } }); assert.equal(h2.status, 201, "a second chair is free at that time");
  assert.equal((await call("DELETE", `/holds/${h2.body.holdId}`, { org: S.orgId })).status, 200);
  assert.equal((await call("POST", "/holds", { org: S.orgId, body: { ...body("kx-h3"), endsAt: sl.startsAt } })).status, 400);
});

test("S03 forms due before the next visit; filled from the app (no Dental account link needed for a signed Kiorly call); no longer due", async () => {
  const counsel = { ...who.admin(S.orgId), permissions: ["dental.view", "dental.consent.manage"] };
  ok(await w.call(counsel, "POST", "/v1/forms/templates", { templateRef: "intake", kind: "INTAKE", title: { en: "Before your visit", ar: "قبل زيارتك" }, fields: [{ id: "pain", kind: "YES_NO", label: { en: "Any pain?", ar: "هل تشعر بألم؟" }, required: true }] }));
  ok(await w.call(counsel, "POST", "/v1/forms/templates/intake:v1/publish", { expectedRev: 1 }));
  const due = await call("GET", `/patients/${S.patient}/forms-due`, { org: S.orgId }); assert.equal(due.status, 200, JSON.stringify(due.body));
  const f = due.body.items.find((x: any) => x.templateRef === "intake"); assert.equal(f.kind, "INTAKE"); assert.equal(f.reason, "BEFORE_VISIT"); assert.ok(f.dueBy, "due before the booked visit");
  assert.equal((await call("GET", "/forms/templates/intake", { org: S.orgId })).body.version, 1);
  const sub = await call("POST", "/forms/templates/intake/submissions", { org: S.orgId, body: { patientRef: S.patient, answers: { pain: true } } }); assert.equal(sub.status, 201, JSON.stringify(sub.body)); assert.match(sub.body.answersSha256, /^[a-f0-9]{64}$/);
  assert.ok(!(await call("GET", `/patients/${S.patient}/forms-due`, { org: S.orgId })).body.items.some((x: any) => x.templateRef === "intake"), "filled: no longer due");
  assert.equal((await call("GET", "/patients/nobody/forms-due", { org: S.orgId })).status, 404);
});

test("S16 plans: behind dental.patient_app (launch-locked); estimate digest and wording; acceptance needs the same version and digest and approved wording", async () => {
  const dr = who.dentist(S.orgId);
  ok(await w.call(who.admin(S.orgId), "PUT", "/v1/config/price-list", { currency: "EGP", pricesMinor: { "KD-EXAM": 30_000, "KD-FILL-COMP": 90_000 } }));
  ok(await w.call(dr, "POST", "/v1/plans", { planId: "vp1", patientRef: S.patient, items: [{ id: "i1", procedureCode: "KD-EXAM", phase: 1 }, { id: "i2", procedureCode: "KD-FILL-COMP", phase: 2, tooth: 16, surfaces: ["O"] }] }));
  ok(await w.call(dr, "POST", "/v1/plans/vp1/present", {}));
  const off = await call("GET", `/patients/${S.patient}/plans`, { org: S.orgId }); assert.equal(off.status, 403); assert.equal(off.body.key, "dental.patient_app");
  ok(await w.call(who.kiorly(S.orgId), "PUT", `/v1/admin/organizations/${S.orgId}/flags`, { flags: { "dental.patient_app": true }, gateEvidence: { "dental.patient_app": "TEST-GATE" } }));
  const pl = await call("GET", `/patients/${S.patient}/plans`, { org: S.orgId }); assert.equal(pl.status, 200, JSON.stringify(pl.body));
  const v = pl.body.items.find((x: any) => x.planRef === "vp1"); assert.equal(v.state, "PRESENTED"); assert.equal(v.estimate.totalMinor, 120_000); assert.equal(v.phases.length, 2); assert.match(v.estimateSha256, /^[a-f0-9]{64}$/);
  const acc = (b: object) => call("POST", "/plans/vp1/acceptance", { org: S.orgId, body: { planVersion: v.version, estimateSha256: v.estimateSha256, acceptedAt: "2027-02-10T08:00:00.000Z", patientRef: S.patient, ...b } });
  assert.equal((await acc({})).body.code, "TEMPLATE_NOT_APPROVED", "no approved wording, no remote acceptance");
  await giveConsent(w, S.orgId, S.patient, "c-wording"); // approves the general form once for the organisation
  const v2 = (await call("GET", `/patients/${S.patient}/plans`, { org: S.orgId })).body.items.find((x: any) => x.planRef === "vp1"); assert.equal(v2.acceptanceWording.status, "APPROVED");
  assert.equal((await acc({ estimateSha256: "0".repeat(64) })).body.code, "PLAN_CHANGED"); assert.equal((await acc({ planVersion: v.version + 1 })).status, 409);
  ok(await w.call(who.admin(S.orgId), "PUT", "/v1/config/price-list", { currency: "EGP", pricesMinor: { "KD-EXAM": 35_000, "KD-FILL-COMP": 90_000 } }));
  assert.equal((await acc({})).body.code, "PLAN_CHANGED", "a price change changes the estimate digest");
  const v3 = (await call("GET", `/patients/${S.patient}/plans`, { org: S.orgId })).body.items.find((x: any) => x.planRef === "vp1");
  const done = await acc({ estimateSha256: v3.estimateSha256 }); assert.equal(done.status, 200, JSON.stringify(done.body)); assert.equal(done.body.state, "ACCEPTED");
  assert.equal(ok(await w.call(dr, "GET", "/v1/plans/vp1")).plan.clinical.state, "ACCEPTED");
  assert.equal((await call("GET", "/patients/x/programmes", { org: S.orgId })).body.code, "ROUTE_NOT_SERVED");
});

test("a bearer token cannot claim the Kiorly vertical marker", () => {
  const tok = w.tokens.sign({ userId: "x", orgId: S.orgId, role: "SERVICE", permissions: ["dental.patient_service"], via: "KIOREX_VERTICAL" }, 60);
  assert.equal(w.tokens.verify(tok).via, undefined);
});

test("worded forms (KVF 1.10, contracts 1.69.0): legal review needed to publish; the patient app gets the wording in both languages, valid against the contract", async () => {
  const counsel = { ...who.admin(S.orgId), permissions: ["dental.view", "dental.consent.manage"] };
  ok(await w.call(counsel, "POST", "/v1/forms/templates", { templateRef: "worded", kind: "QUESTIONNAIRE", title: { en: "Aftercare", ar: "الرعاية بعد العلاج" }, body: { en: "Please read before answering.", ar: "يرجى القراءة قبل الإجابة." }, requiresLegalReview: true, fields: [{ id: "ok", kind: "YES_NO", label: { en: "Understood?", ar: "هل فهمت؟" } }] }));
  assert.notEqual((await w.call(counsel, "POST", "/v1/forms/templates/worded:v1/publish", { expectedRev: 1 })).status, 200, "worded form needs a legal review reference");
  ok(await w.call(counsel, "POST", "/v1/forms/templates/worded:v1/publish", { legalReviewRef: "LR-SYN-2", expectedRev: 1 }));
  const due = await call("GET", `/patients/${S.patient}/forms-due`, { org: S.orgId }); assert.ok(due.body.items.some((x: any) => x.templateRef === "worded"), "worded forms now reach the patient app");
  const t = await call("GET", "/forms/templates/worded", { org: S.orgId }); assert.equal(t.status, 200); assert.equal(t.body.body.ar, "يرجى القراءة قبل الإجابة."); assert.equal(t.body.requiresLegalReview, true);
  // the response is checked against the published contracts 1.69.0 form-template schema (JSON Schema, compiled with Ajv)
  const { createRequire } = await import("node:module"); const req = createRequire(import.meta.url);
  const { readFileSync } = await import("node:fs"); const { dirname, join } = await import("node:path");
  const schema = JSON.parse(readFileSync(join(dirname(req.resolve("@kiorly/contracts/package.json")), "types/form-template.schema.json"), "utf8")); const Ajv = (req("ajv/dist/2020") as { default?: unknown }).default ?? req("ajv/dist/2020");
  const ajv = new (Ajv as new (o: object) => { compile(s: object): ((d: unknown) => boolean) & { errors?: unknown } })({ strict: false, allErrors: true });
  const check = ajv.compile(schema); assert.equal(check(t.body), true, JSON.stringify(check.errors));
});
