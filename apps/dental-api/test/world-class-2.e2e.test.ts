import test, { after, before } from "node:test";
import assert from "node:assert/strict";
import { buildSite, createWorld, giveConsent, iso, ok, who } from "./helpers.ts";
import type { World } from "./helpers.ts";
import { givePhotoConsent } from "./photo-consent-helpers.ts";

/** Wave 2 world-class rows, part 2: D02, D03, D05, D08, D09 and S02, S05, S07, S08, S11, S15, S18, plus the flag gates. */
let w: World;
before(async () => { w = await createWorld(); });
after(async () => { await w.close(); });
const PNG = Buffer.concat([Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a]), Buffer.alloc(64, 7)]).toString("base64");
const fd = (org: string) => ({ ...who.viewer(org), userId: "fd-1", permissions: ["dental.view", "dental.front_desk"] });
const bill = (org: string) => ({ ...who.viewer(org), userId: "bill-1", permissions: ["dental.view", "dental.billing.view", "dental.billing.manage"] });
const lead = (org: string) => ({ ...who.dentist(org), userId: "lead-1", permissions: [...who.dentist(org).permissions, "dental.prescribe", "dental.admin", "dental.front_desk"] });
const patient = async (org: string, ref: string, optIn = true) => ok(await w.call(fd(org), "POST", "/v1/patients", { patientRef: ref, dob: "1990-01-01", profile: { fullName: `Synthetic ${ref}`, locale: "en", messagingOptIn: optIn, allergies: [], conditions: [], medications: [] } }));
const prices = (org: string) => w.call(who.admin(org), "PUT", "/v1/config/price-list", { currency: "EGP", pricesMinor: { "KD-EXAM": 30_000, "KD-FILL-COMP": 90_000, "KD-CROWN": 400_000, "KD-EXTRACT": 60_000 } });

test("calendar refuses a malformed date (bug: the error was returned, not thrown)", async () => {
  const s = await buildSite(w, { label: "bug1" });
  assert.equal((await w.call(fd(s.orgId), "GET", "/v1/calendar?date=tomorrow")).status, 400);
});

test("D02 plan options: up to four options compared side by side; accepting one declines the others; a fifth option is refused", async () => {
  const s = await buildSite(w, { label: "d02" }); const dr = who.dentist(s.orgId); await prices(s.orgId);
  ok(await w.call(dr, "POST", "/v1/plans", { planId: "pa", patientRef: s.patient, items: [{ id: "i1", procedureCode: "KD-FILL-COMP", phase: 1, tooth: 16, surfaces: ["O"] }] }));
  ok(await w.call(dr, "POST", "/v1/plans/pa/options", { planId: "pb", items: [{ id: "i1", procedureCode: "KD-CROWN", phase: 1, tooth: 16 }] }));
  ok(await w.call(dr, "POST", "/v1/plans/pa/options", { planId: "pc", items: [{ id: "i1", procedureCode: "KD-EXTRACT", phase: 1, tooth: 16 }] }));
  ok(await w.call(dr, "POST", "/v1/plans/pa/options", { planId: "pd", items: [{ id: "i1", procedureCode: "KD-EXAM", phase: 1 }] }));
  assert.equal((await w.call(dr, "POST", "/v1/plans/pa/options", { planId: "pe", items: [{ id: "i1", procedureCode: "KD-EXAM", phase: 1 }] })).status, 400, "at most four options");
  const cmp = ok(await w.call(dr, "GET", "/v1/plans/pa/options")); assert.equal(cmp.options.length, 4);
  ok(await w.call(dr, "POST", "/v1/plans/pb/present", {})); await giveConsent(w, s.orgId, s.patient, "c-pb"); ok(await w.call(dr, "POST", "/v1/plans/pb/accept", { by: "PATIENT", consentRef: "c-pb" }));
  const after2 = ok(await w.call(dr, "GET", "/v1/plans/pa")); assert.notEqual(after2.plan?.clinical?.state ?? after2.clinical?.state, "ACCEPTED");
});

test("D03 unscheduled worklist and case acceptance; D08 lab readiness; D05 annotations are calibrated or have no length", async () => {
  const s = await buildSite(w, { label: "d03" }); const dr = who.dentist(s.orgId); await prices(s.orgId);
  ok(await w.call(dr, "POST", "/v1/plans", { planId: "pw", patientRef: s.patient, items: [{ id: "i1", procedureCode: "KD-EXAM", phase: 1 }] }));
  ok(await w.call(dr, "POST", "/v1/plans/pw/present", {})); await giveConsent(w, s.orgId, s.patient, "c-pw"); ok(await w.call(dr, "POST", "/v1/plans/pw/accept", { by: "PATIENT", consentRef: "c-pw" }));
  const wl = ok(await w.call(dr, "GET", "/v1/worklists/unscheduled")); assert.ok(JSON.stringify(wl).includes("pw"));
  const ca = ok(await w.call(dr, "GET", "/v1/reports/case-acceptance?from=2027-01-01T00:00:00.000Z&to=2027-03-01T00:00:00.000Z")); assert.ok(ca !== null);
  ok(await w.call(dr, "GET", "/v1/lab-readiness"));
  await givePhotoConsent(w, s.orgId, s.patient, "c-photo-img");
  const up = ok(await w.call({ ...dr, permissions: [...dr.permissions, "dental.front_desk"] }, "POST", "/v1/attachments", { attachmentId: "img1", patientRef: s.patient, kind: "PHOTO", filename: "x.png", mime: "image/png", dataBase64: PNG }));
  void up;
  const l1 = ok(await w.call(dr, "POST", "/v1/attachments/img1/annotations", { annotationId: "an1", kind: "LINE", points: [{ x: 0.1, y: 0.1 }, { x: 0.4, y: 0.5 }] }));
  assert.equal(l1.lengthMm, null, "no calibration, no length");
  const l2 = ok(await w.call(dr, "POST", "/v1/attachments/img1/annotations", { annotationId: "an2", kind: "LINE", points: [{ x: 0, y: 0 }, { x: 0.5, y: 0 }], mmPerImageWidth: 40 }));
  assert.equal(l2.lengthMm, 20);
  assert.equal((await w.call(dr, "POST", "/v1/attachments/img1/annotations", { annotationId: "an3", kind: "POINT", points: [{ x: 2, y: 0 }] })).status, 400);
});

test("D09 Rx templates: a draft cannot be used; a controlled word is refused; approved template creates a DRAFT prescription only for a verified prescriber", async () => {
  const s = await buildSite(w, { label: "d09" }); const L = lead(s.orgId);
  const seeded = ok(await w.call(L, "POST", "/v1/rx-templates/seed", {})); void seeded;
  const list = ok(await w.call(L, "GET", "/v1/rx-templates")).templates; assert.ok(list.length >= 3); const t = list[0];
  assert.equal((await w.call(L, "POST", `/v1/rx-templates/${t.id}/prescribe`, { prescriptionId: "rx1", patientRef: s.patient })).body.code, "TEMPLATE_NOT_APPROVED");
  ok(await w.call(L, "POST", `/v1/rx-templates/${t.id}/approve`, { reviewedBy: "Dental lead (synthetic)" }));
  assert.equal((await w.call({ ...L, credentialStatus: "UNVERIFIED" }, "POST", `/v1/rx-templates/${t.id}/prescribe`, { prescriptionId: "rx2", patientRef: s.patient })).body.code, "CREDENTIAL_REQUIRED");
  const rx = ok(await w.call(L, "POST", `/v1/rx-templates/${t.id}/prescribe`, { prescriptionId: "rx3", patientRef: s.patient })); assert.equal(rx.prescription.status, "DRAFT");
  assert.notEqual((await w.call(L, "POST", "/v1/rx-templates", { name: "bad", indication: "pain", items: [{ drug: "tramadol 50mg", dose: "1 tab", frequency: "q8h", durationDays: 3 }] })).status, 200);
});

test("S02 waitlist offers only to opted-in patients; the first acceptance wins; S07 recall due list is a plan, nothing is sent", async () => {
  const s = await buildSite(w, { label: "s02" }); const f = fd(s.orgId); await patient(s.orgId, "in", true); await patient(s.orgId, "out", false);
  ok(await w.call(f, "POST", "/v1/waitlist", { entryId: "e-in", patientRef: "in", serviceRef: "dental_cleaning" }));
  ok(await w.call(f, "POST", "/v1/waitlist", { entryId: "e-out", patientRef: "out", serviceRef: "dental_cleaning" }));
  const o = ok(await w.call(f, "POST", "/v1/waitlist/offers", { slotRef: "slot1", serviceRef: "dental_cleaning", startsAt: iso("11"), endsAt: iso("11", "45"), chairId: "chair1" }));
  assert.equal(o.sent, false); assert.ok(o.offers.every((x: any) => x.entryId !== "e-out")); assert.ok(o.phoneOnly.includes("e-out"));
  const offer = o.offers[0]; assert.ok(offer);
  assert.equal(ok(await w.call(f, "POST", "/v1/waitlist/offers/slot1/answer", { offerId: offer.offerId, answer: "ACCEPT" })).result, "ACCEPTED");
  const due = ok(await w.call(f, "GET", "/v1/followups/due")); assert.equal(due.sent, false);
});

test("S05 instalments on an issued invoice; S18 ledger export CSV with no tax-authority filing; S08 a low score opens a complaint once", async () => {
  const s = await buildSite(w, { label: "s05" }); const dr = who.dentist(s.orgId); const b = bill(s.orgId); await prices(s.orgId);
  ok(await w.call(dr, "POST", "/v1/plans", { planId: "pl", patientRef: s.patient, items: [{ id: "i1", procedureCode: "KD-FILL-COMP", phase: 1, tooth: 16, surfaces: ["O"] }] }));
  ok(await w.call(dr, "POST", "/v1/plans/pl/present", {})); await giveConsent(w, s.orgId, s.patient, "c-pl"); ok(await w.call(dr, "POST", "/v1/plans/pl/accept", { by: "PATIENT", consentRef: "c-pl" }));
  ok(await w.call(dr, "POST", "/v1/plans/pl/items/i1/session", {}));
  ok(await w.call(b, "POST", "/v1/invoices", { invoiceId: "inv1", patientRef: s.patient, planId: "pl", itemIds: ["i1"] })); ok(await w.call(b, "POST", "/v1/invoices/inv1/issue", {}));
  const ip = ok(await w.call(b, "POST", "/v1/invoices/inv1/instalment-plan", { count: 4, depositMinor: 30_000, firstDueDate: "2027-03-01" })); assert.ok(ip.planRef);
  const st = ok(await w.call(b, "GET", "/v1/invoices/inv1/instalment-plan")); assert.match(st.note, /nothing is charged/);
  const led = ok(await w.call(b, "GET", "/v1/exports/ledger?month=2027-02")); assert.ok(led.csv.length > 0); assert.equal(led.rows.length, 1);
  const lx = await fetch(`${w.base}/v1/exports/ledger?month=2027-02&format=xlsx`, { headers: { authorization: `Bearer ${w.tokens.sign(b, 60)}` } });
  assert.equal(lx.status, 200); assert.match(lx.headers.get("content-disposition") ?? "", /dental-ledger-2027-02\.xlsx/); const zip = Buffer.from(await lx.arrayBuffer()); assert.equal(zip.subarray(0, 2).toString(), "PK");
  assert.ok(zip.includes(Buffer.from("gross_amount")), "the shared ledger column set");
  const f = { ...fd(s.orgId) };
  ok(await w.call(f, "POST", "/v1/appointments", { appointmentId: "v1", patientRef: s.patient, chairId: "chair1", dentistId: "dr-1", reason: "x", start: iso("09"), end: iso("09", "30") }));
  const fb = ok(await w.call(f, "POST", "/v1/feedback", { responseId: "fb1", appointmentId: "v1", patientRef: s.patient, answers: { nps: 3 } })); assert.equal(fb.lowScore, true);
  assert.equal((await w.call(f, "POST", "/v1/feedback", { responseId: "fb2", appointmentId: "v1", patientRef: s.patient, answers: { nps: 9 } })).body.code, "DUPLICATE");
  const sum = ok(await w.call(who.admin(s.orgId), "GET", "/v1/feedback/summary")); assert.equal(sum.complaints.length, 1);
});

test("S11 equipment due list and downtime; S15 telehealth issues a join token and records nothing", async () => {
  const s = await buildSite(w, { label: "s11" }); const a = who.admin(s.orgId);
  ok(await w.call(a, "POST", "/v1/equipment-assets", { assetRef: "autoclave-1", name: "Autoclave", category: "STERILIZER", resourceRefs: [], schedules: [{ kind: "SERVICE", everyDays: 180, lastDoneOn: "2026-06-01" }] }));
  const due = ok(await w.call(a, "GET", "/v1/equipment-assets/due")); assert.equal(due.items.length, 1);
  ok(await w.call(a, "POST", "/v1/downtime", { downtimeId: "d1", resourceRef: "chair1", reason: "repair" }));
  ok(await w.call(a, "POST", "/v1/downtime/d1/close", { endsAt: iso("12") }));
  const f = fd(s.orgId);
  ok(await w.call(f, "POST", "/v1/appointments", { appointmentId: "t1", patientRef: s.patient, chairId: "chair1", dentistId: "dr-1", reason: "x", start: iso("09"), end: iso("09", "30") }));
  const th = ok(await w.call(f, "POST", "/v1/telehealth", { appointmentId: "t1" })); assert.ok(th.patientJoinToken); assert.match(th.note, /mock/);
});

test("flags: with a Module flag switched off the operation is refused (FEATURE_DISABLED)", async () => {
  const s = await buildSite(w, { label: "flg" });
  ok(await w.call(who.kiorly(s.orgId), "PUT", `/v1/admin/organizations/${s.orgId}/flags`, { flags: { "dental.inventory": false, "dental.online_booking": false }, gateEvidence: {} }));
  assert.equal((await w.call(who.admin(s.orgId), "POST", "/v1/inventory/items", { sku: "x", name: "x" })).body.code, "FEATURE_DISABLED");
  assert.equal((await w.call(fd(s.orgId), "GET", "/v1/booking/slots?serviceRef=dental_consultation&date=2027-02-11")).body.code, "FEATURE_DISABLED");
});
