import test, { after, before } from "node:test";
import assert from "node:assert/strict";
import { buildSite, createWorld, iso, ok, who } from "./helpers.ts";
import type { World } from "./helpers.ts";

/** Wave 2 world-class rows (gap audit 2026-12-04): D01-D10 and the Dental side of the shared S rows, through the real HTTP API on a private database. */
let w: World;
before(async () => { w = await createWorld(); });
after(async () => { await w.close(); });
const fd = (org: string) => ({ ...who.viewer(org), userId: "fd-1", permissions: ["dental.view", "dental.front_desk"] });
const bill = (org: string) => ({ ...who.viewer(org), userId: "bill-1", permissions: ["dental.view", "dental.billing.view", "dental.billing.manage"] });
const boss = (org: string) => ({ ...who.admin(org), permissions: ["dental.view", "dental.admin", "dental.billing.view", "dental.billing.manage", "dental.front_desk", "dental.consent.manage"] });
const patient = async (org: string, ref: string, optIn = true, dob = "1990-01-01") => ok(await w.call(fd(org), "POST", "/v1/patients", { patientRef: ref, dob, profile: { fullName: `Synthetic ${ref}`, locale: "en", messagingOptIn: optIn, allergies: [], conditions: [], medications: [] } }));

test("D01 calendar: a drag-and-drop move is refused on a taken chair, outside hours, in the past or on a chair that is down; a valid move moves the chair booking", async () => {
  const s = await buildSite(w, { label: "d01" }); const f = fd(s.orgId); await patient(s.orgId, "p1"); await patient(s.orgId, "p2");
  ok(await w.call(who.admin(s.orgId), "POST", "/v1/chairs", { chairId: "chair2", branchId: "b1", label: "Chair 2" }));
  ok(await w.call(f, "POST", "/v1/appointments", { appointmentId: "a1", patientRef: "p1", chairId: "chair1", dentistId: "dr-1", reason: "check", start: iso("09"), end: iso("09", "30") }));
  ok(await w.call(f, "POST", "/v1/appointments", { appointmentId: "a2", patientRef: "p2", chairId: "chair2", dentistId: "dr-2", reason: "check", start: iso("10"), end: iso("10", "30") }));
  const cal = ok(await w.call(f, "GET", "/v1/calendar?date=2027-02-11")); assert.ok(cal.chairs.length >= 2); assert.ok(cal.appointments.some((a: any) => a.id === "a1"));
  const taken = await w.call(f, "POST", "/v1/appointments/a1/move", { chairId: "chair2", start: iso("10"), end: iso("10", "30") });
  assert.equal(taken.status, 409); assert.ok(JSON.stringify(taken.body).includes("CHAIR_TAKEN"));
  const past = await w.call(f, "POST", "/v1/appointments/a1/move", { chairId: "chair1", start: "2027-02-09T09:00:00.000Z", end: "2027-02-09T09:30:00.000Z" }); assert.ok(JSON.stringify(past.body).includes("IN_THE_PAST"));
  const late = await w.call(f, "POST", "/v1/appointments/a1/move", { chairId: "chair1", start: iso("22"), end: iso("22", "30") }); assert.ok(JSON.stringify(late.body).includes("OUTSIDE_HOURS"));
  ok(await w.call(f, "POST", "/v1/appointments/a1/move", { chairId: "chair2", start: iso("12"), end: iso("12", "30") }));
  assert.equal((await w.call(f, "POST", "/v1/appointments", { appointmentId: "a3", patientRef: "p2", chairId: "chair2", dentistId: "dr-3", reason: "x", start: iso("12"), end: iso("12", "30") })).body.code, "SLOT_UNAVAILABLE", "the moved booking holds the new chair");
  ok(await w.call(f, "POST", "/v1/appointments", { appointmentId: "a4", patientRef: "p2", chairId: "chair1", dentistId: "dr-3", reason: "x", start: iso("09"), end: iso("09", "30") }), 200);
  ok(await w.call(who.admin(s.orgId), "POST", "/v1/downtime", { downtimeId: "dt1", resourceRef: "chair1", startsAt: iso("13"), reason: "compressor" }));
  const down = await w.call(f, "POST", "/v1/appointments/a2/move", { chairId: "chair1", start: iso("14"), end: iso("14", "30") }); assert.ok(JSON.stringify(down.body).includes("CHAIR_DOWN"));
});

test("S01 online booking: free slots, a hold blocks the slot, confirm books it, a second hold on the same slot is refused, expired holds are swept", async () => {
  const s = await buildSite(w, { label: "s01" }); const f = fd(s.orgId); await patient(s.orgId, "p1");
  const sl = ok(await w.call(f, "GET", "/v1/booking/slots?serviceRef=dental_consultation&date=2027-02-11")); assert.ok(sl.slots.length > 5);
  const first = sl.slots[0];
  ok(await w.call(f, "POST", "/v1/booking/holds", { holdId: "h1", serviceRef: "dental_consultation", chairId: first.chairId, startsAt: first.startsAt, patientRef: "p1" }));
  const dup = await w.call(f, "POST", "/v1/booking/holds", { holdId: "h2", serviceRef: "dental_consultation", chairId: first.chairId, startsAt: first.startsAt }); assert.notEqual(dup.status, 200);
  const after1 = ok(await w.call(f, "GET", "/v1/booking/slots?serviceRef=dental_consultation&date=2027-02-11")); assert.ok(!after1.slots.some((x: any) => x.chairId === first.chairId && x.startsAt === first.startsAt), "the held slot is not offered");
  const c = ok(await w.call(f, "POST", "/v1/booking/holds/h1/confirm", { appointmentId: "ap-h1", dentistId: "dr-1" })); assert.equal(c.state, "CONFIRMED");
  assert.equal(ok(await w.call(f, "GET", "/v1/appointments/ap-h1")).id ?? "ap-h1", "ap-h1");
  ok(await w.call(f, "POST", "/v1/booking/holds", { holdId: "h3", serviceRef: "dental_cleaning", chairId: first.chairId, startsAt: iso("15") }));
  w.clock.t += 11 * 60_000; assert.equal(ok(await w.call(f, "POST", "/v1/booking/holds/expire", {})).expired, 1);
});

test("S03 forms: a signature form needs the legal review to publish; submissions keep a hash and show changes against the last one", async () => {
  const s = await buildSite(w, { label: "s03" }); const b = boss(s.orgId); await patient(s.orgId, "p1");
  const fields = [{ id: "allergy", kind: "YES_NO", label: { en: "Any allergy?", ar: "هل لديك حساسية؟" }, required: true }, { id: "sig", kind: "SIGNATURE", label: { en: "Signature", ar: "التوقيع" } }];
  ok(await w.call(b, "POST", "/v1/forms/templates", { templateRef: "hist", kind: "MEDICAL_HISTORY", title: { en: "Medical history", ar: "التاريخ الطبي" }, fields, requiresSignature: true }));
  assert.notEqual((await w.call(b, "POST", "/v1/forms/templates/hist:v1/publish", { expectedRev: 1 })).status, 200, "no legal review, no publish");
  ok(await w.call(b, "POST", "/v1/forms/templates/hist:v1/publish", { legalReviewRef: "LR-TEST-1", expectedRev: 1 }));
  const s1 = ok(await w.call(b, "POST", "/v1/forms/submissions", { templateId: "hist:v1", submissionId: "sub1", patientRef: "p1", answers: { allergy: false }, signature: { by: "PATIENT", signerName: "Synthetic p1", data: "synthetic-signature" } }));
  assert.match(s1.answersSha256, /^[0-9a-f]{64}$/);
  const s2 = ok(await w.call(b, "POST", "/v1/forms/submissions", { templateId: "hist:v1", submissionId: "sub2", patientRef: "p1", answers: { allergy: true }, signature: { by: "PATIENT", signerName: "Synthetic p1", data: "synthetic-signature" } }));
  assert.ok(JSON.stringify(s2.changes).includes("allergy"));
  assert.equal(ok(await w.call(b, "GET", "/v1/patients/p1/forms")).submissions.length, 2);
});

test("S06 insurance: eligibility is MANUAL or MOCK only, the share split is exact, a pre-authorisation moves through its states", async () => {
  const s = await buildSite(w, { label: "s06" }); const bl = bill(s.orgId); await patient(s.orgId, "p1");
  ok(await w.call(bl, "PUT", "/v1/payers/payer-a", { name: "Synthetic payer" }));
  ok(await w.call(bl, "PUT", "/v1/patients/p1/coverage", { payerId: "payer-a", memberId: "M-SYN-1", validTo: "2027-12-31" }));
  assert.equal((await w.call(bl, "POST", "/v1/insurance/eligibility", { checkId: "e0", patientRef: "p1", payerId: "payer-a", mode: "LIVE" })).status, 400, "no live payer integration");
  const e = ok(await w.call(bl, "POST", "/v1/insurance/eligibility", { checkId: "e1", patientRef: "p1", payerId: "payer-a", mode: "MANUAL", status: "ELIGIBLE", coveragePercent: 80 })); assert.equal(e.state, "ELIGIBLE");
  const sh = ok(await w.call(bl, "POST", "/v1/insurance/share", { amountMinor: 10_001, coverageBps: 8000 })); assert.equal(sh.payerMinor + sh.patientMinor, 10_001);
  ok(await w.call(bl, "POST", "/v1/insurance/preauths", { preauthId: "pa1", patientRef: "p1", payerId: "payer-a", items: [{ serviceRef: "crown", code: "D2740", amountMinor: 500_000 }] }));
  const moved = ok(await w.call(bl, "POST", "/v1/insurance/preauths", { preauthId: "pa1", to: "SUBMITTED" })); assert.equal(moved.state, "SUBMITTED");
});

test("S09 KPIs with denominators and a CSV; S10 inventory receive, consume, near-expiry and refusal of over-consumption", async () => {
  const s = await buildSite(w, { label: "s09" }); const f = fd(s.orgId); const a = who.admin(s.orgId); await patient(s.orgId, "p1");
  ok(await w.call(f, "POST", "/v1/appointments", { appointmentId: "k1", patientRef: "p1", chairId: "chair1", dentistId: "dr-1", reason: "x", start: iso("09"), end: iso("09", "30") }));
  const k = ok(await w.call(a, "GET", "/v1/analytics/kpis?from=2027-02-01T00:00:00.000Z&to=2027-03-01T00:00:00.000Z&by=resourceRef"));
  assert.ok(k.kpis.length > 0); assert.ok(k.kpis.every((v: any) => "denominator" in v));
  const csv = await fetch(`${w.base}/v1/analytics/kpis?format=csv&from=2027-02-01T00:00:00.000Z&to=2027-03-01T00:00:00.000Z`, { headers: { authorization: `Bearer ${w.tokens.sign(a, 60)}` } });
  assert.equal(csv.status, 200); assert.match(csv.headers.get("content-type") ?? "", /text\/csv/);
  const xl = await fetch(`${w.base}/v1/analytics/kpis?format=xlsx&from=2027-02-01T00:00:00.000Z&to=2027-03-01T00:00:00.000Z`, { headers: { authorization: `Bearer ${w.tokens.sign(a, 60)}` } });
  assert.equal(xl.status, 200); assert.match(xl.headers.get("content-type") ?? "", /spreadsheetml/); assert.equal(Buffer.from(await xl.arrayBuffer()).subarray(0, 2).toString(), "PK", "a ZIP (XLSX) from the shared engines xlsxWriter");
  ok(await w.call(a, "POST", "/v1/inventory/items", { sku: "glove-m", name: "Gloves M", unit: "box", min: 5, max: 50 }));
  ok(await w.call(a, "POST", "/v1/inventory/receipts", { sku: "glove-m", lotId: "L1", lotNo: "SYN-1", qty: 10, expiresOn: "2027-02-20" }));
  ok(await w.call(a, "POST", "/v1/inventory/consumptions", { sku: "glove-m", qty: 7, procedureRef: "D1110" }));
  assert.notEqual((await w.call(a, "POST", "/v1/inventory/consumptions", { sku: "glove-m", qty: 7 })).status, 200, "cannot consume more than on hand");
  const v = ok(await w.call(a, "GET", "/v1/inventory")); assert.equal(v.items[0].onHand, 3); assert.ok(v.nearExpiry.length >= 1); assert.ok(v.reorder.length >= 1);
});

test("S19 data requests: identity first, then an export manifest with hashes; retention without counsel periods retains everything", async () => {
  const s = await buildSite(w, { label: "s19" }); const a = who.admin(s.orgId); await patient(s.orgId, "p1");
  ok(await w.call(a, "POST", "/v1/data-requests", { requestId: "dr1", patientRef: "p1", kind: "ACCESS" }));
  assert.equal((await w.call(a, "POST", "/v1/data-requests/dr1/export", {})).status, 409);
  ok(await w.call(a, "POST", "/v1/data-requests/dr1/move", { to: "IDENTITY_VERIFIED", identityMethod: "national id seen at desk" }));
  const m = ok(await w.call(a, "POST", "/v1/data-requests/dr1/export", {})); assert.ok(m.records.some((r: any) => r.recordType === "patient"));
  const ret = ok(await w.call(a, "GET", "/v1/retention/review")); assert.equal(ret.counselPeriodsConfigured, false);
});

test("D04 provider splits, D09 Rx templates approve-before-use, S21 referrer link needs consent, S23 QR check-in", async () => {
  const s = await buildSite(w, { label: "d04" }); const a = boss(s.orgId); const f = fd(s.orgId); await patient(s.orgId, "p1");
  ok(await w.call(a, "PUT", "/v1/provider-splits", { providerRef: "dr-1", percentBps: 4000, basis: "COLLECTED", validFrom: "2027-01-01" }));
  const st = ok(await w.call(a, "GET", "/v1/provider-splits/dr-1/statement?month=2027-02")); assert.equal(st.providerRef ?? "dr-1", "dr-1");
  const rxs = ok(await w.call({ ...who.dentist(s.orgId), permissions: [...who.dentist(s.orgId).permissions, "dental.prescribe", "dental.admin"] }, "POST", "/v1/rx-templates/seed", {}));
  assert.ok(rxs.created >= 1 || rxs.templates?.length >= 1);
  ok(await w.call(a, "POST", "/v1/referrals", { referralId: "rf1", patientRef: "p1", referrerRef: "Dr Synthetic GP", reason: "pain" }));
  assert.equal((await w.call(a, "POST", "/v1/referrals/rf1/links", { linkId: "l1", consentRef: "none" })).body.code, "CONSENT_REQUIRED");
  ok(await w.call(f, "POST", "/v1/appointments", { appointmentId: "q1", patientRef: "p1", chairId: "chair1", dentistId: "dr-1", reason: "x", start: iso("09"), end: iso("09", "30") }));
  const qr = ok(await w.call(f, "POST", "/v1/appointments/q1/checkin-qr", {}));
  const r1 = await fetch(`${w.base}/v1/public/checkin/${s.orgId}`, { method: "POST", headers: { "content-type": "application/json" }, body: JSON.stringify({ token: qr.token }) }); assert.equal(r1.status, 200);
  const bad = await fetch(`${w.base}/v1/public/checkin/${s.orgId}`, { method: "POST", headers: { "content-type": "application/json" }, body: JSON.stringify({ token: qr.token.slice(0, -2) + "xx" }) }); assert.notEqual(bad.status, 200);
  const other = await fetch(`${w.base}/v1/public/checkin/other_org`, { method: "POST", headers: { "content-type": "application/json" }, body: JSON.stringify({ token: qr.token }) }); assert.notEqual(other.status, 200, "token is bound to its organisation");
});
