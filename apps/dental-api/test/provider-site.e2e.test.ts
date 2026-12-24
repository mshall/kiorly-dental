// V6-B06: the service plane behind a practice's own website, through the real HTTP API on a throwaway PostgreSQL. Synthetic practices only.
import test, { after, before } from "node:test";
import assert from "node:assert/strict";
import { randomUUID } from "node:crypto";
import { signControlPlaneRequest } from "@kiorly/contracts";
import { ALL_FLAGS, buildSite, createWorld, ok, who } from "./helpers.ts";
import type { Site, World } from "./helpers.ts";

const CRED = { productKey: "site-test-key", secret: "s".repeat(48) };
const FLAGS = [...ALL_FLAGS, "dental.passport_portal"];
let w: World; let A: Site; let B: Site; let publicRef = "";
// 2027-02-11 is a Thursday; the default clinic zone is Africa/Cairo (UTC+2): 08:00Z is 10:00 at the clinic.
const at = (h: string, m = "00") => `2027-02-11T${h}:${m}:00.000Z`;

async function call(action: string, body: unknown, o: { secret?: string; key?: string; headers?: Record<string, string>; world?: World } = {}) {
  const world = o.world ?? w; const path = `/v1/site-service/${action}`; const raw = JSON.stringify(body);
  const signed = o.headers ?? signControlPlaneRequest({ productKey: o.key ?? CRED.productKey, productSecret: o.secret ?? CRED.secret, method: "POST", path, body: raw }).headers;
  const res = await fetch(world.base + path, { method: "POST", headers: { "content-type": "application/json", ...signed }, body: raw });
  return { status: res.status, body: await res.json() as any };
}
const scope = (s: Site, o: Record<string, unknown> = {}) => ({ orgRef: s.orgId, branchIds: ["b1"], ...o });
const holdBody = (s: Site, hour: string, o: Record<string, unknown> = {}) => scope(s, { requestKey: randomUUID(), branchId: "b1", serviceRef: "dental_consultation", clinicianId: publicRef, chairId: "chair1", equipmentIds: [], start: at(hour), end: at(hour, "30"), ownerRef: `guest-${randomUUID()}`, holdMinutes: 15, contact: { name: "Synthetic Visitor", phone: "+20 100 000 0000" }, ...o });
const profile = { enabled: true, branches: [{ branchId: "b1", name: { en: "Main", ar: "الرئيسي" } }], services: ["dental_consultation", "dental_emergency"].map((serviceRef) => ({ serviceRef, priceMinor: 30000, currency: "EGP", branchIds: ["b1"], bookableOnline: true, acceptMode: "REQUEST" })), paymentOptions: [{ code: "CASH", label: { en: "Cash", ar: "نقدي" } }] };
const listing = { listed: true, name: { en: "Dr Synthetic", ar: "د. تجريبي" }, branchIds: ["b1"], specialties: ["GENERAL"], languages: ["ar"] };
const dr = (s: Site) => who.dentist(s.orgId);

async function licence(s: Site) {
  ok(await w.call(who.admin(s.orgId), "POST", "/v1/credentials", { credentialId: "lic-1", staffRef: "dr-1", kind: "PROFESSIONAL_LICENCE", issuer: "Synthetic syndicate", documentRef: "doc-1", number: "X-1", issuedOn: "2026-01-01", expiresOn: "2029-01-01" }));
  ok(await w.call({ ...who.admin(s.orgId), userId: "admin-2" }, "POST", "/v1/credentials/lic-1/verify", {}));
}

before(async () => {
  w = await createWorld({ providerSite: CRED });
  A = await buildSite(w, { flags: FLAGS, label: "psa" }); B = await buildSite(w, { flags: FLAGS, label: "psb" });
});
after(async () => { await w.close(); });

test("the door: no credential = 404; wrong secret, wrong key, unsigned and replayed calls = 401", async () => {
  const none = await createWorld();
  try { assert.equal((await call("facility", { orgRef: "x", branchIds: ["b1"] }, { world: none })).status, 404); } finally { await none.close(); }
  assert.equal((await call("facility", scope(A), { secret: "z".repeat(48) })).status, 401);
  assert.equal((await call("facility", scope(A), { key: "other-key-000" })).status, 401);
  assert.equal((await call("facility", scope(A), { headers: {} })).status, 401);
  const h = signControlPlaneRequest({ productKey: CRED.productKey, productSecret: CRED.secret, method: "POST", path: "/v1/site-service/facility", body: JSON.stringify(scope(A)) }).headers;
  assert.notEqual((await call("facility", scope(A), { headers: h })).status, 401);
  assert.equal((await call("facility", scope(A), { headers: h })).status, 401);
  // a staff token is not a site signature
  const res = await fetch(w.base + "/v1/site-service/facility", { method: "POST", headers: { authorization: `Bearer ${w.tokens.sign(who.admin(A.orgId), 60)}` }, body: JSON.stringify(scope(A)) });
  assert.equal(res.status, 401);
});

test("nothing is served before the practice publishes, or while the launch-locked flag is off", async () => {
  assert.equal((await call("facility", scope(A))).status, 404);
  const off = await buildSite(w, { label: "psoff" });
  const save = await w.call(who.admin(off.orgId), "PUT", "/v1/provider-site/profile", profile);
  assert.equal(save.body.code, "FEATURE_DISABLED");
  assert.equal((await call("facility", scope(off))).status, 404);
  assert.equal((await call("facility", scope(A, { orgRef: "no-such-org" }))).status, 404);
});

test("practitioners appear only by their own consent with a verified licence", async () => {
  ok(await w.call(who.admin(A.orgId), "PUT", "/v1/provider-site/profile", profile));
  assert.equal((await w.call(who.admin(A.orgId), "PUT", "/v1/provider-site/my-listing", listing)).body.code, "FORBIDDEN", "an admin cannot consent for a practitioner");
  ok(await w.call(dr(A), "PUT", "/v1/provider-site/my-listing", listing));
  assert.deepEqual(ok(await call("facility", scope(A))).team, [], "no verified licence yet");
  await licence(A);
  const f = ok(await call("facility", scope(A)));
  assert.equal(f.team.length, 1); publicRef = f.team[0].practitionerRef;
  assert.notEqual(publicRef, "dr-1"); assert.equal(JSON.stringify(f).includes("dr-1"), false, "no staff id leaves");
  assert.deepEqual(f.services.map((s: any) => [s.serviceRef, s.kind, s.depositMinor]), [["dental_consultation", "CONSULTATION", 0], ["dental_emergency", "URGENT_REQUEST", 0]]);
});

test("tenant and branch scope are enforced by the server", async () => {
  assert.equal((await call("facility", scope(B))).status, 404, "another practice has published nothing");
  const other = ok(await call("facility", scope(A, { branchIds: ["b2"] })));
  assert.deepEqual([other.branches, other.services, other.team], [[], [], []]);
  assert.equal((await call("facility", scope(A, { branchIds: [] }))).status, 400);
  assert.equal((await call("resources", scope(A, { branchId: "b1", branchIds: ["b2"], from: at("00"), to: at("23") }))).status, 404);
  assert.equal((await call("hold", holdBody(A, "08", { branchIds: ["b2"] }))).status, 404);
});

test("availability, hold, idempotency, confirm: the desk and the website share one calendar", async () => {
  const res = ok(await call("resources", scope(A, { branchId: "b1", from: at("00"), to: at("23") })));
  assert.equal(res.clinicians[0].id, publicRef); assert.equal(res.chairs[0].id, "chair1");
  const body = holdBody(A, "08");
  const h = ok(await call("hold", body)); assert.equal(h.state, "HELD"); assert.equal(h.clinicianId, publicRef);
  assert.equal(ok(await call("hold", body)).appointmentRef, h.appointmentRef, "a retry answers the same hold");
  assert.equal((await call("hold", { ...body, start: at("09"), end: at("09", "30") })).body.code, "IDEMPOTENCY_KEY_REUSED");
  assert.equal((await call("hold", holdBody(A, "08"))).body.code, "SLOT_UNAVAILABLE", "the same clinician and chair");
  assert.equal((await call("confirm", scope(A, { appointmentRef: h.appointmentRef, branchIds: ["b2"] }))).status, 404);
  assert.equal((await call("appointment", scope(B, { appointmentRef: h.appointmentRef }))).status, 404, "another practice cannot read it");
  assert.equal(ok(await call("confirm", scope(A, { appointmentRef: h.appointmentRef }))).state, "CONFIRMED");
  assert.equal(ok(await call("confirm", scope(A, { appointmentRef: h.appointmentRef }))).state, "CONFIRMED");
  // the front desk cannot book the dentist over it
  const desk = await w.call(dr(A), "POST", "/v1/appointments", { appointmentId: "desk-1", patientRef: "pt1", chairId: "chair1", dentistId: "dr-1", start: at("08"), end: at("08", "30"), reason: "Check-up" });
  assert.equal(desk.body.code, "SLOT_UNAVAILABLE", JSON.stringify(desk.body));
  const list = ok(await w.call(who.admin(A.orgId), "GET", "/v1/provider-site/reservations")).items;
  assert.equal(list.length, 1); assert.equal(list[0].contact.name, "Synthetic Visitor");
  assert.equal(ok(await w.call(who.admin(B.orgId), "GET", "/v1/provider-site/reservations")).items.length, 0);
  // registering the visitor consumes the reservation; a mismatching booking is refused
  const attach = { appointmentId: "desk-2", patientRef: "pt1", chairId: "chair1", dentistId: "dr-1", reason: "Website visit", siteReservationId: h.appointmentRef };
  assert.equal((await w.call(dr(A), "POST", "/v1/appointments", { ...attach, start: at("09"), end: at("09", "30") })).status, 400);
  ok(await w.call(dr(A), "POST", "/v1/appointments", { ...attach, start: at("08"), end: at("08", "30") }));
  assert.equal(ok(await call("appointment", scope(A, { appointmentRef: h.appointmentRef }))).state, "CONFIRMED");
  assert.equal(ok(await call("cancel", scope(A, { appointmentRef: h.appointmentRef }))).state, "CANCELLED");
  assert.equal((await w.db.system((c) => c.query("select state from appointments where org_id=$1 and id='desk-2'", [A.orgId]))).rows[0].state, "CANCELLED");
});

test("a desk booking made first wins; outside hours, wrong duration and unlisted clinicians are refused", async () => {
  ok(await w.call(dr(A), "POST", "/v1/appointments", { appointmentId: "desk-3", patientRef: "pt1", chairId: "chair1", dentistId: "dr-1", start: at("10"), end: at("10", "30"), reason: "Check-up" }));
  assert.equal((await call("hold", holdBody(A, "10"))).body.code, "SLOT_UNAVAILABLE");
  assert.equal((await call("hold", holdBody(A, "01"))).body.code, "SLOT_UNAVAILABLE");
  assert.equal((await call("hold", holdBody(A, "11", { end: at("12") }))).status, 400);
  assert.equal((await call("hold", holdBody(A, "11", { clinicianId: "dr-1" }))).body.code, "SLOT_UNAVAILABLE");
  const busy = ok(await call("resources", scope(A, { branchId: "b1", from: at("00"), to: at("23") })));
  assert.equal(JSON.stringify(busy).includes("pt1"), false, "no patient reference leaves");
});

test("an expired hold cannot be confirmed; one visitor cannot fill the calendar", async () => {
  const h = ok(await call("hold", holdBody(A, "11")));
  w.clock.t += 16 * 60_000;
  assert.equal((await call("confirm", scope(A, { appointmentRef: h.appointmentRef }))).body.code, "INVALID_TRANSITION");
  assert.equal(ok(await call("appointment", scope(A, { appointmentRef: h.appointmentRef }))).state, "CANCELLED");
  const owner = "guest-greedy";
  for (const hr of ["11", "12", "13"]) ok(await call("hold", holdBody(A, hr, { ownerRef: owner })));
  assert.equal((await call("hold", holdBody(A, "14", { ownerRef: owner }))).status, 409);
});

test("an urgent request is a receipt in the practice's list, never an appointment; contact is dropped once handled", async () => {
  const body = scope(A, { requestKey: "urgent-1", branchId: "b1", serviceRef: "dental_emergency", ownerRef: "guest-u", contact: { name: "Synthetic Urgent", phone: "+20 100 000 0001" } });
  assert.equal((await call("urgent", { ...body, requestKey: "urgent-0", contact: undefined })).status, 400);
  const u = ok(await call("urgent", body)); assert.equal(ok(await call("urgent", body)).triageRef, u.triageRef);
  ok(await w.call(who.admin(A.orgId), "POST", `/v1/provider-site/reservations/${u.triageRef}/close`, {}));
  assert.equal((await w.db.system((c) => c.query("select contact, state from provider_site_reservations where id=$1", [u.triageRef]))).rows[0].contact, null);
});

test("withdrawing consent or switching the flag off removes the practice from the website; release still works", async () => {
  const h = ok(await call("hold", holdBody(A, "15")));
  ok(await w.call(who.admin(A.orgId), "POST", "/v1/provider-site/listings/dr-1/withdraw", {}));
  assert.deepEqual(ok(await call("facility", scope(A))).team, []);
  await w.db.system((c) => c.query("update flag_state set enabled=false where org_id=$1 and key='dental.passport_portal'", [A.orgId]));
  assert.equal((await call("facility", scope(A))).status, 404);
  assert.equal((await call("confirm", scope(A, { appointmentRef: h.appointmentRef }))).status, 404);
  assert.equal(ok(await call("cancel", scope(A, { appointmentRef: h.appointmentRef }))).state, "CANCELLED");
});
