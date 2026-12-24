// G01 lane product-dental (Dental as a specialty). Real PostgreSQL, real HTTP API, synthetic data only. Test-only: no behaviour change.
// Closes API-level gaps found by the CODE-READ audit: plan versions, phases and sessions through the API; versioned consent; acceptance analytics with real numbers;
// "clinician-entered facts stay distinct from proposed work" (runtime and a static write-site guard); partial completion, cancellation and the five-surface agreement
// (chart history, inventory, remaining plan, patient view, statement).
import test, { after, before } from "node:test";
import assert from "node:assert/strict";
import { readdirSync, readFileSync } from "node:fs";
import { buildSite, createWorld, giveConsent, ok, who } from "./helpers.ts";
import type { Site, World } from "./helpers.ts";

let w: World; let S: Site;
const SRC = new URL("../src/", import.meta.url);
before(async () => { w = await createWorld(); S = await buildSite(w, { label: "g01s07" }); });
after(async () => { await w.close(); });

const fd = (org: string) => ({ ...who.viewer(org), userId: "fd-1", permissions: ["dental.view", "dental.front_desk", "dental.plan"] });
const bill = (org: string) => ({ ...who.viewer(org), userId: "bill-1", permissions: ["dental.view", "dental.billing.view", "dental.billing.manage"] });
const prices = async (org: string) => ok(await w.call(who.admin(org), "PUT", "/v1/config/fee-schedule", { currency: "EGP", pricesMinor: { "KD-EXAM": 30000, "KD-FILL-COMP": 80000, "KD-SCALE": 20000 } }));
async function presentAndAccept(org: string, patient: string, planId: string, consentId: string) {
  const dr = who.dentist(org);
  ok(await w.call(dr, "POST", `/v1/plans/${planId}/present`, {})); await giveConsent(w, org, patient, consentId);
  return ok(await w.call(dr, "POST", `/v1/plans/${planId}/accept`, { by: "PATIENT", consentRef: consentId }));
}

test("plan versions, phases and sessions through the API: a revision is a new version, the accepted one is kept, the new one needs its own acceptance", async () => {
  const s = await buildSite(w, { label: "ver" }); const dr = who.dentist(s.orgId); await prices(s.orgId);
  const items = [{ id: "a", procedureCode: "KD-EXAM", phase: 1 }, { id: "b", procedureCode: "KD-FILL-COMP", phase: 2, tooth: 16, surfaces: ["O"], dependsOn: ["a"], sessionsPlanned: 3 }];
  ok(await w.call(dr, "POST", "/v1/plans", { planId: "v1", patientRef: s.patient, items }));
  const acc = await presentAndAccept(s.orgId, s.patient, "v1", "c-v1");
  assert.equal(acc.plan.version, 1); assert.match(acc.plan.acceptedDigest, /^[0-9a-f]{64}$/);
  // phases: phase 2 waits for phase 1 (dependency), sessions are counted per item
  assert.equal((await w.call(dr, "POST", "/v1/plans/v1/items/b/session", {})).body.code, "CANNOT_START");
  ok(await w.call(dr, "POST", "/v1/plans/v1/items/a/session", {}));
  const one = ok(await w.call(dr, "POST", "/v1/plans/v1/items/b/session", {}));
  const b = one.plan.items.find((i: any) => i.id === "b"); assert.deepEqual([b.status, b.sessionsDone, b.sessionsPlanned], ["IN_PROGRESS", 1, 3]);
  assert.equal(one.plan.clinical.state, "IN_PROGRESS");
  assert.equal(ok(await w.call(dr, "GET", "/v1/plans/v1/status")).progress.sessionsDone, 2);
  // the clinician revises the plan: version 2 supersedes version 1; version 1 stays readable with its acceptance
  const v2 = ok(await w.call(dr, "POST", "/v1/plans", { planId: "v2", patientRef: s.patient, supersedesPlanId: "v1", items: [...items, { id: "c", procedureCode: "KD-SCALE", phase: 3 }] }));
  assert.equal(v2.plan.version, 2); assert.equal(v2.plan.supersedesPlanId, "v1"); assert.equal(v2.plan.clinical.state, "DRAFT"); assert.equal(v2.plan.acceptance, null);
  const old = ok(await w.call(dr, "GET", "/v1/plans/v1")).plan;
  assert.equal(old.clinical.state, "SUPERSEDED"); assert.equal(old.acceptedDigest, acc.plan.acceptedDigest, "the accepted version keeps what the patient accepted"); assert.equal(old.acceptance.consentRef, "c-v1");
  assert.deepEqual(ok(await w.call(dr, "GET", `/v1/patients/${s.patient}/plans`)).plans.map((p: any) => [p.id, p.plan.version]), [["v1", 1], ["v2", 2]], "both versions are listed");
  // the new version cannot start work until the patient accepts it
  assert.equal((await w.call(dr, "POST", "/v1/plans/v2/items/a/session", {})).body.code, "CANNOT_START");
  assert.equal((await w.call(dr, "POST", "/v1/plans/v1/items/b/session", {})).body.code, "CANNOT_START", "a superseded version is closed for work");
  await presentAndAccept(s.orgId, s.patient, "v2", "c-v2");
  assert.notEqual(ok(await w.call(dr, "GET", "/v1/plans/v2")).plan.acceptedDigest, old.acceptedDigest, "a different plan is a different acceptance");
  ok(await w.call(dr, "POST", "/v1/plans/v2/items/a/session", {}));
});

test("versioned consent: a new approved form version retires the old one; a consent signed earlier keeps the version and wording digest it was signed with", async () => {
  const s = await buildSite(w, { label: "cv" }); const dr = who.dentist(s.orgId);
  await giveConsent(w, s.orgId, s.patient, "cv-1");
  const counsel = { ...who.viewer(s.orgId), userId: "counsel-2", permissions: ["dental.view", "dental.consent.manage"] };
  const first = ok(await w.call(dr, "GET", `/v1/patients/${s.patient}/consents`)).consents.find((c: any) => c.id === "cv-1").consent;
  assert.equal(first.templateVersion, 1); assert.match(first.bodyDigest, /^[0-9a-f]{64}$/);
  const tpl = ok(await w.call(counsel, "GET", "/v1/consent-templates")).templates.find((x: any) => x.template.kind === "GENERAL_TREATMENT");
  const v2 = ok(await w.call(counsel, "POST", "/v1/consent-templates", { templateId: "tpl-general-v2", kind: "GENERAL_TREATMENT", titleEn: "General treatment (revised)", titleAr: "علاج عام (منقح)", bodyEn: "Revised synthetic wording for the test.", bodyAr: "نص تجريبي منقح." }));
  assert.equal(v2.template.version, 2); assert.equal(v2.template.status, "DRAFT");
  assert.equal((await w.call(dr, "POST", "/v1/consents", { consentId: "cv-2", patientRef: s.patient, templateId: "tpl-general-v2", by: "PATIENT", signerName: "T", method: "TYPED", signature: "T", locale: "en" })).body.code, "TEMPLATE_NOT_APPROVED", "a draft version cannot be signed");
  ok(await w.call(counsel, "POST", "/v1/consent-templates/tpl-general-v2/approve", { legalReviewRef: "TEST-LEGAL-REVIEW-2" }));
  const after_ = ok(await w.call(counsel, "GET", "/v1/consent-templates")).templates.filter((x: any) => x.template.kind === "GENERAL_TREATMENT");
  assert.deepEqual(after_.map((x: any) => [x.template.version, x.template.status]).sort(), [[1, "RETIRED"], [2, "APPROVED"]]);
  assert.equal((await w.call(dr, "POST", "/v1/consents", { consentId: "cv-3", patientRef: s.patient, templateId: tpl.id, by: "PATIENT", signerName: "T", method: "TYPED", signature: "T", locale: "en" })).body.code, "TEMPLATE_NOT_APPROVED", "the retired version cannot be signed again");
  ok(await w.call(dr, "POST", "/v1/consents", { consentId: "cv-2", patientRef: s.patient, templateId: "tpl-general-v2", by: "PATIENT", signerName: "T", method: "TYPED", signature: "T", locale: "en" }));
  const list = ok(await w.call(dr, "GET", `/v1/patients/${s.patient}/consents`)).consents;
  const c1 = list.find((c: any) => c.id === "cv-1").consent, c2 = list.find((c: any) => c.id === "cv-2").consent;
  assert.deepEqual([c1.templateVersion, c2.templateVersion], [1, 2]); assert.equal(c1.bodyDigest, first.bodyDigest, "the earlier consent is untouched by the new version"); assert.notEqual(c1.bodyDigest, c2.bodyDigest);
});

test("plan acceptance analytics: rate = accepted / presented with the denominator shown; drafts and cancelled plans are not presented; no presented plan means no rate, not 0 percent", async () => {
  const s = await buildSite(w, { label: "an" }); const dr = who.dentist(s.orgId); await prices(s.orgId);
  for (const id of ["p1", "p2", "p3", "p4", "p5"]) ok(await w.call(dr, "POST", "/v1/plans", { planId: id, patientRef: s.patient, items: [{ id: "i", procedureCode: "KD-EXAM", phase: 1 }] }));
  for (const id of ["p1", "p2", "p3", "p4"]) ok(await w.call(dr, "POST", `/v1/plans/${id}/present`, {}));
  await giveConsent(w, s.orgId, s.patient, "c-an");
  ok(await w.call(dr, "POST", "/v1/plans/p1/accept", { by: "PATIENT", consentRef: "c-an" }));
  ok(await w.call(dr, "POST", "/v1/plans/p2/decline", {}));
  ok(await w.call(dr, "POST", "/v1/plans/p4/cancel", {}));
  // p3 stays presented and unanswered; p5 is a draft
  const r = ok(await w.call(dr, "GET", "/v1/reports/case-acceptance"));
  assert.deepEqual([r.accepted, r.presented, r.rate], [1, 3, 33.3], "p1 accepted of p1, p2, p3 presented (p4 cancelled, p5 draft)");
  const pipe = ok(await w.call(dr, "GET", "/v1/dashboard/plans"));
  assert.equal(pipe.counts.ACCEPTED, 1); assert.equal(pipe.counts.DECLINED, 1); assert.equal(pipe.counts.PRESENTED, 1); assert.equal(pipe.counts.CANCELLED, 1); assert.equal(pipe.counts.DRAFT, 1); assert.equal(pipe.total, 5);
  const none = await buildSite(w, { label: "an0" });
  assert.equal(ok(await w.call(who.dentist(none.orgId), "GET", "/v1/reports/case-acceptance")).rate, null, "no presented plan: no rate, not 0 percent");
});

test("clinician-entered facts stay distinct from proposed work: planning, acceptance, treatment and cancellation never write the chart; the chart never writes the plan", async () => {
  // static guard: only charts.ts may write the chart tables (exams, perio_charts); chart code never writes plans
  const files = readdirSync(SRC).filter((f) => f.endsWith(".ts") && !f.endsWith(".test.ts") && !f.endsWith(".node.test.ts"));
  const writes = (re: RegExp) => files.filter((f) => re.test(readFileSync(new URL(f, SRC), "utf8")));
  assert.deepEqual(writes(/\b(insert\s+into|update|delete\s+from)\s+(exams|perio_charts)\b/i), ["charts.ts"], "chart rows are written by the chart module only");
  assert.ok(!/\b(insert\s+into|update|delete\s+from)\s+plans\b/i.test(readFileSync(new URL("charts.ts", SRC), "utf8")), "the chart module never writes a plan");
  // runtime: a signed chart is the clinician's record; plan work around it leaves it byte-for-byte unchanged
  const s = await buildSite(w, { label: "dist" }); const dr = who.dentist(s.orgId); await prices(s.orgId);
  ok(await w.call(dr, "POST", "/v1/exams", { examId: "ex", patientRef: s.patient, dentition: "PERMANENT" }));
  ok(await w.call(dr, "PUT", "/v1/exams/ex/teeth/16", { findings: [{ condition: "CARIES", surfaces: ["O"] }] }));
  const signed = ok(await w.call(dr, "POST", "/v1/exams/ex/sign", {})); assert.equal(signed.status, "SIGNED");
  ok(await w.call(dr, "POST", "/v1/plans", { planId: "dp", patientRef: s.patient, items: [{ id: "x", procedureCode: "KD-EXAM", phase: 1 }, { id: "f", procedureCode: "KD-FILL-COMP", phase: 2, tooth: 16, surfaces: ["O"], dependsOn: ["x"], findings: [{ condition: "RESTORATION" }], condition: "RESTORATION" }, { id: "g", procedureCode: "KD-SCALE", phase: 3 }] }));
  assert.ok(!JSON.stringify(ok(await w.call(dr, "GET", "/v1/plans/dp")).plan).includes("RESTORATION"), "a proposed filling does not carry or imply a charted condition");
  const frozen = JSON.stringify(ok(await w.call(dr, "GET", "/v1/exams/ex")));
  await presentAndAccept(s.orgId, s.patient, "dp", "c-dist");
  ok(await w.call(dr, "POST", "/v1/plans/dp/items/x/session", {})); ok(await w.call(dr, "POST", "/v1/plans/dp/items/f/session", {}));
  ok(await w.call(dr, "POST", "/v1/plans/dp/items/g/status", { status: "CANCELLED", reason: "patient declined" }));
  assert.equal(JSON.stringify(ok(await w.call(dr, "GET", "/v1/exams/ex"))), frozen, "completing the filling does not change the charted caries: the dentist charts the restoration in a new signed version");
  assert.notEqual((await w.call(dr, "PUT", "/v1/exams/ex/teeth/16", { findings: [{ condition: "RESTORATION", surfaces: ["O"], material: "COMPOSITE" }] })).status, 200, "a signed chart is not edited, it is amended");
  assert.equal(ok(await w.call(dr, "GET", "/v1/plans/dp")).plan.items.find((i: any) => i.id === "f").status, "DONE");
});

test("partial completion, cancellation, and agreement of chart history, inventory, remaining plan, patient view and statement", async () => {
  await prices(S.orgId);
  const dr = who.dentist(S.orgId), adm = who.admin(S.orgId), billing = bill(S.orgId), desk = fd(S.orgId);
  // chart history: the clinician charts caries on 16 and 26 and signs
  ok(await w.call(dr, "POST", "/v1/exams", { examId: "e1", patientRef: S.patient, dentition: "PERMANENT" }));
  for (const t of [16, 26]) ok(await w.call(dr, "PUT", `/v1/exams/e1/teeth/${t}`, { findings: [{ condition: "CARIES", surfaces: ["O"] }] }));
  ok(await w.call(dr, "POST", "/v1/exams/e1/sign", {}));
  // proposed work: exam, two fillings, a scaling the patient later drops
  ok(await w.call(dr, "POST", "/v1/plans", { planId: "pc", patientRef: S.patient, items: [
    { id: "i1", procedureCode: "KD-EXAM", phase: 1 }, { id: "i2", procedureCode: "KD-FILL-COMP", phase: 2, tooth: 16, surfaces: ["O"], dependsOn: ["i1"] },
    { id: "i3", procedureCode: "KD-FILL-COMP", phase: 2, tooth: 26, surfaces: ["O"], dependsOn: ["i1"] }, { id: "i4", procedureCode: "KD-SCALE", phase: 3 }] }));
  await presentAndAccept(S.orgId, S.patient, "pc", "c-pc");
  const q1 = ok(await w.call(billing, "POST", "/v1/plans/pc/quotations", { quotationId: "qc1" })); assert.equal(q1.totalMinor, 210000);
  // partial completion: exam and the first filling are done, with one lot of material used; the second filling and the scaling are still open
  ok(await w.call(dr, "POST", "/v1/plans/pc/items/i1/session", {})); ok(await w.call(dr, "POST", "/v1/plans/pc/items/i2/session", {}));
  ok(await w.call(adm, "POST", "/v1/material-lots", { lotId: "lot-g01", kind: "RESTORATIVE", name: "Composite A2", manufacturer: "Fixture Dental", reference: "CA2", lot: "L-G01", expiry: "2030-01-01", qty: 5, unitCostMinor: 10000 }));
  ok(await w.call(dr, "POST", "/v1/material-usages", { usageId: "use-g01", lotId: "lot-g01", patientRef: S.patient, planId: "pc", itemId: "i2", tooth: 16 }));
  // cancellation: the patient drops the scaling; the plan stays open with the other items; the quotation is re-issued without it
  ok(await w.call(dr, "POST", "/v1/plans/pc/items/i4/status", { status: "CANCELLED", reason: "patient declined" }));
  const q2 = ok(await w.call(billing, "POST", "/v1/plans/pc/quotations", { quotationId: "qc2" })); assert.equal(q2.totalMinor, 190000, "the cancelled item is not quoted"); assert.equal(q2.lines.some((l: any) => l.itemId === "i4"), false);
  // statement: invoice for the finished stages, part paid
  const inv = ok(await w.call(billing, "POST", "/v1/invoices", { invoiceId: "inv-g01", patientRef: S.patient, planId: "pc", itemIds: ["i1", "i2"], extraLines: [] })); ok(await w.call(billing, "POST", "/v1/invoices/inv-g01/issue", {}));
  const part = ok(await w.call(billing, "POST", "/v1/invoices/inv-g01/payments", { amountMinor: 50000, method: "CASH" }));
  assert.equal(inv.totalMinor, 110000); assert.equal(part.balanceMinor, 60000);
  // chart history after treatment: the dentist charts the restoration as a new signed version; the first version is kept
  ok(await w.call(dr, "POST", "/v1/exams/e1/amend", { reason: "restoration placed on 16", examId: "e2" }));
  const exams = ok(await w.call(dr, "GET", "/v1/exams/e1"));
  assert.equal(exams.findings["16"][0].condition, "CARIES", "the signed first version still says caries");

  // 1. remaining plan
  const st = ok(await w.call(dr, "GET", "/v1/plans/pc/status"));
  assert.deepEqual([st.progress.items, st.progress.itemsDone, st.progress.sessionsPlanned, st.progress.sessionsDone], [3, 2, 3, 2], "three live items, two done; the cancelled item is outside the denominator");
  assert.equal(st.clinical, "IN_PROGRESS");
  // 2. inventory: one unit used, on a done item, on the charted tooth
  const lot = ok(await w.call(dr, "GET", "/v1/material-lots")).lots.find((l: any) => l.id === "lot-g01");
  assert.deepEqual([lot.qtyReceived, lot.qtyUsed, lot.qtyRemaining], [5, 1, 4]);
  const mats = ok(await w.call(dr, "GET", `/v1/patients/${S.patient}/materials`)).uses; assert.deepEqual(mats.map((u: any) => [u.itemId, u.tooth]), [["i2", 16]]);
  // 3. patient view through the linked account
  const svc = { userId: "kiorly-platform", orgId: S.orgId, role: "SERVICE" as const, permissions: ["dental.patient_service"] };
  ok(await w.call(who.kiorly(S.orgId), "PUT", `/v1/admin/organizations/${S.orgId}/flags`, { flags: { "dental.patient_app": true }, gateEvidence: { "dental.patient_app": "COUNSEL-REF" } }));
  const code = ok(await w.call(desk, "POST", `/v1/patients/${S.patient}/link-code`, {})).code; ok(await w.call(svc, "POST", "/v1/service/link/redeem", { code, kiorlyUserRef: "kx-user-g01" }));
  const home = ok(await w.call(svc, "POST", "/v1/service/patient-home", { patientRef: S.patient, kiorlyUserRef: "kx-user-g01" }));
  const view = home.plans.find((p: any) => p.id === "pc"); const items = view.phases.flatMap((p: any) => p.items);
  assert.deepEqual(items.map((i: any) => [i.id, i.status]), [["i1", "DONE"], ["i2", "DONE"], ["i3", "PLANNED"]], "the cancelled item is gone from the patient's plan; done and remaining are shown");
  assert.equal(items.filter((i: any) => i.status === "DONE").length, st.progress.itemsDone, "patient view and remaining plan agree on what is done");
  assert.equal(view.totalMinor, q2.totalMinor, "patient total equals the current quotation");
  // 4. statement: the account the patient sees is the invoice
  assert.deepEqual([view.account.totalMinor, view.account.paidMinor, view.account.remainingMinor], [inv.totalMinor, part.paidMinor, part.balanceMinor]);
  assert.equal(items.filter((i: any) => i.status === "DONE").reduce((a: number, i: any) => a + i.priceMinor, 0), inv.totalMinor, "what is done and billed adds up to the statement total");
  // 5. quotation, invoice and the open balance of the plan
  assert.equal(q2.totalMinor - view.account.totalMinor, items.find((i: any) => i.id === "i3").priceMinor, "quoted minus invoiced is exactly the price of the open item");
});
