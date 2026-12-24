// G01 lane product-dental: the Passport proposal. Real PostgreSQL, real HTTP API, synthetic data only.
// A clinician issues the proposal (services they selected, their explanation and inclusions, their expected dates, the price from a quotation); the patient reads it
// through the linked account with the live facts (stages, what is done, billed, paid and left, the instalment schedule, consent, the next visit).
import test, { after, before } from "node:test";
import assert from "node:assert/strict";
import { buildSite, createWorld, giveConsent, iso, ok, who } from "./helpers.ts";
import type { Site, World } from "./helpers.ts";

let w: World; let S: Site;
before(async () => { w = await createWorld(); S = await buildSite(w, { label: "g01prop" }); });
after(async () => { await w.close(); });

const desk = (o: string) => ({ ...who.viewer(o), userId: "fd-1", permissions: ["dental.view", "dental.front_desk", "dental.plan"] });
const bill = (o: string) => ({ ...who.viewer(o), userId: "bill-1", permissions: ["dental.view", "dental.billing.view", "dental.billing.manage"] });
const svc = (o: string) => ({ userId: "kiorly-platform", orgId: o, role: "SERVICE" as const, permissions: ["dental.patient_service"] });
const NOTES = { i1: { explanation: "A full check of teeth and gums so that the plan fits you.", inclusions: ["X-ray if needed", "Written findings"] },
  i2: { explanation: "A tooth-coloured filling on the chewing surface of tooth 16.", inclusions: ["Local anaesthetic", "Polishing"], expectedOn: "2027-02-20" },
  i3: { explanation: "A crown made by an external laboratory; two visits.", inclusions: ["Laboratory fee", "Temporary crown"] } };

async function link(org: string, patient: string, user: string) {
  ok(await w.call(who.kiorly(org), "PUT", `/v1/admin/organizations/${org}/flags`, { flags: { "dental.patient_app": true }, gateEvidence: { "dental.patient_app": "COUNSEL-REF" } }));
  const code = ok(await w.call(desk(org), "POST", `/v1/patients/${patient}/link-code`, {})).code; ok(await w.call(svc(org), "POST", "/v1/service/link/redeem", { code, kiorlyUserRef: user }));
}

test("a clinician issues a proposal and the patient reads services, stages, expected dates, price breakdown, inclusions, remaining amounts, instalments, consent and the next appointment", async () => {
  const dr = who.dentist(S.orgId), billing = bill(S.orgId);
  ok(await w.call(who.admin(S.orgId), "PUT", "/v1/config/fee-schedule", { currency: "EGP", pricesMinor: { "KD-EXAM": 30000, "KD-FILL-COMP": 80000, "KD-CROWN": 150000, "KD-SCALE": 20000 } }));
  ok(await w.call(dr, "POST", "/v1/plans", { planId: "pp", patientRef: S.patient, items: [
    { id: "i1", procedureCode: "KD-EXAM", phase: 1 }, { id: "i2", procedureCode: "KD-FILL-COMP", phase: 2, tooth: 16, surfaces: ["O"], dependsOn: ["i1"], note: "internal remark" },
    { id: "i3", procedureCode: "KD-CROWN", phase: 3, tooth: 26, dependsOn: ["i1"] }, { id: "i4", procedureCode: "KD-SCALE", phase: 3 }] }));
  ok(await w.call(dr, "POST", "/v1/plans/pp/items/i4/status", { status: "CANCELLED", reason: "patient does not want it" }));
  ok(await w.call(dr, "POST", "/v1/plans/pp/present", {}));
  const q = ok(await w.call(billing, "POST", "/v1/plans/pp/quotations", { quotationId: "qp", discounts: {} })); assert.equal(q.totalMinor, 260000);
  // refusals before anything is issued
  assert.equal((await w.call(desk(S.orgId), "POST", "/v1/plans/pp/passport-proposals", { proposalId: "x", quotationId: "qp", items: NOTES })).status, 403, "only a clinician issues it");
  assert.equal((await w.call(dr, "POST", "/v1/plans/pp/passport-proposals", { proposalId: "x", quotationId: "qp", items: { i1: NOTES.i1, i2: NOTES.i2 } })).body.code, "PROPOSAL_EXPLANATION_MISSING", "no invented explanation for the crown");
  assert.equal((await w.call(dr, "POST", "/v1/plans/pp/passport-proposals", { proposalId: "x", quotationId: "qp", items: { ...NOTES, i4: { explanation: "scaling" } } })).body.code, "PROPOSAL_ITEM_UNKNOWN", "a cancelled item is not part of the proposal");
  assert.equal((await w.call(dr, "POST", "/v1/plans/pp/passport-proposals", { proposalId: "x", quotationId: "qp", items: { ...NOTES, i2: { ...NOTES.i2, expectedOn: "soon" } } })).body.code, "PROPOSAL_DATE_INVALID");
  assert.equal((await w.call(dr, "POST", "/v1/plans/pp/passport-proposals", { proposalId: "x", quotationId: "nope", items: NOTES })).status, 404);
  assert.equal((await w.call(dr, "GET", "/v1/plans/pp/passport-proposal")).status, 404, "nothing issued yet");
  const issued = ok(await w.call(dr, "POST", "/v1/plans/pp/passport-proposals", { proposalId: "prop1", quotationId: "qp", items: NOTES }));
  assert.equal(issued.state, "ISSUED"); assert.match(issued.proposal.digest, /^[0-9a-f]{64}$/); assert.equal(issued.proposal.quotationDigest, q.digest);

  // consent, money and visits around the proposal
  await giveConsent(w, S.orgId, S.patient, "c-pp"); ok(await w.call(dr, "POST", "/v1/plans/pp/accept", { by: "PATIENT", consentRef: "c-pp" }));
  ok(await w.call(billing, "POST", "/v1/invoices", { invoiceId: "inv-pp", patientRef: S.patient, planId: "pp", itemIds: ["i1"], extraLines: [] })); ok(await w.call(billing, "POST", "/v1/invoices/inv-pp/issue", {}));
  ok(await w.call(billing, "POST", "/v1/invoices/inv-pp/instalment-plan", { count: 2, depositMinor: 10000, firstDueDate: "2027-03-01" }));
  ok(await w.call(billing, "POST", "/v1/invoices/inv-pp/payments", { amountMinor: 10000, method: "CASH" }));
  ok(await w.call(dr, "POST", "/v1/plans/pp/items/i1/session", {}));
  ok(await w.call(desk(S.orgId), "POST", "/v1/appointments", { appointmentId: "ap-pp", patientRef: S.patient, chairId: S.chair, dentistId: "dr-1", reason: "crown preparation", start: iso("10", "00", "2027-02-24"), end: iso("11", "00", "2027-02-24"), planId: "pp", itemIds: ["i3"] }));
  await link(S.orgId, S.patient, "kx-user-pp");

  const staff = ok(await w.call(dr, "GET", "/v1/plans/pp/passport-proposal")).proposal;
  const got = ok(await w.call(svc(S.orgId), "POST", "/v1/service/passport-proposal", { patientRef: S.patient, kiorlyUserRef: "kx-user-pp" }));
  assert.equal(got.proposals.length, 1); const p = got.proposals[0];
  assert.deepEqual(p, staff, "the patient and staff see the same projection");
  // 1. clinician-selected services, with the clinician's own words
  assert.deepEqual(p.services.map((s: any) => s.itemId), ["i1", "i2", "i3"], "the cancelled item is not offered");
  assert.equal(p.services[1].explanation, NOTES.i2.explanation); assert.equal(p.services[1].nameEn, "Composite restoration"); assert.match(p.services[1].nameAr, /حشو/); assert.deepEqual([p.services[1].tooth, p.services[1].surfaces], [16, ["O"]]);
  // 2. stages
  assert.deepEqual(p.stages.map((s: any) => [s.phase, s.status, s.itemIds]), [[1, "DONE", ["i1"]], [2, "NOT_STARTED", ["i2"]], [3, "NOT_STARTED", ["i3"]]]);
  assert.deepEqual(p.stages.map((s: any) => s.subtotalMinor), [30000, 80000, 150000]);
  // 3. expected dates: clinician's date, a booked visit, nothing otherwise; never invented
  assert.deepEqual(p.services.map((s: any) => [s.itemId, s.expectedOn, s.expectedSource]), [["i1", null, null], ["i2", "2027-02-20", "CLINICIAN"], ["i3", "2027-02-24", "BOOKED_VISIT"]], "a done item shows no date");
  assert.deepEqual(p.stages.map((s: any) => s.expectedOn), [null, "2027-02-20", "2027-02-24"]);
  // 4. price breakdown equals the quotation
  assert.equal(p.price.totalMinor, q.totalMinor); assert.equal(p.price.lines.reduce((a: number, l: any) => a + l.netMinor, 0), q.totalMinor); assert.equal(p.price.quotationDigest, q.digest); assert.equal(p.price.expired, false);
  assert.deepEqual(p.price.lines.map((l: any) => [l.itemId, l.unitMinor, l.discountMinor, l.netMinor]), q.lines.map((l: any) => [l.itemId, l.unitMinor, l.discountMinor, l.totalMinor]));
  // 5. inclusions as the clinician wrote them
  assert.deepEqual(p.services.map((s: any) => s.inclusions), [NOTES.i1.inclusions, NOTES.i2.inclusions, NOTES.i3.inclusions]);
  // 6. remaining amounts agree with the invoice and the quotation
  assert.deepEqual([p.remaining.quotedMinor, p.remaining.billedMinor, p.remaining.paidMinor, p.remaining.owedOnInvoicesMinor, p.remaining.notYetBilledMinor], [260000, 30000, 10000, 20000, 230000]);
  assert.deepEqual([p.remaining.doneServices, p.remaining.openServices], [1, 2]);
  // 7. instalments: the schedule of the invoice, nothing charged by it
  assert.equal(p.instalments.model, "SCHEDULE_ONLY"); assert.equal(p.instalments.depositMinor, 10000); assert.equal(p.instalments.depositPaid, true);
  assert.deepEqual(p.instalments.rows.map((r: any) => [r.dueDate, r.amountMinor, r.status]), [["2027-03-01", 10000, "UPCOMING"], ["2027-04-01", 10000, "UPCOMING"]]);
  assert.deepEqual(p.instalments.nextDue, { dueDate: "2027-03-01", amountMinor: 10000 });
  // 8. consent: the plan acceptance and the crown's own written consent still to come
  assert.deepEqual([p.consent.planAcceptance.state, p.consent.planAcceptance.by, p.consent.planAcceptance.coversThisProposal], ["ACCEPTED", "PATIENT", true]);
  assert.deepEqual(p.consent.itemConsents, [{ itemId: "i3", required: true, recorded: false }]);
  assert.ok(p.notices.includes("ACCEPTANCE_IS_NOT_CONSENT") && p.notices.includes("INSTALMENTS_ARE_A_SCHEDULE_ONLY"));
  // 9. next appointment
  assert.deepEqual([p.nextAppointment.id, p.nextAppointment.start, p.nextAppointment.linkedToPlan], ["ap-pp", iso("10", "00", "2027-02-24"), true]);
  // the projection is an allow-list: no staff note, no patient reference, no consent id, no internal keys
  const text = JSON.stringify(got); assert.ok(!text.includes("internal remark")); assert.ok(!text.includes(`"${S.patient}"`) && !/patientRef/.test(text)); assert.ok(!text.includes("c-pp")); assert.ok(!text.includes("kx-user-pp"));

  // the proposal is frozen, the facts are live: after the crown's consent and a payment the same proposal shows them, its digest unchanged
  await giveConsent(w, S.orgId, S.patient, "c-crown"); ok(await w.call(dr, "POST", "/v1/plans/pp/items/i3/consent", { consentRef: "c-crown" }));
  ok(await w.call(billing, "POST", "/v1/invoices/inv-pp/payments", { amountMinor: 20000, method: "CASH" }));
  const later = ok(await w.call(svc(S.orgId), "POST", "/v1/service/passport-proposal", { patientRef: S.patient, kiorlyUserRef: "kx-user-pp" })).proposals[0];
  assert.equal(later.digest, p.digest); assert.deepEqual(later.consent.itemConsents, [{ itemId: "i3", required: true, recorded: true }]);
  assert.deepEqual([later.remaining.paidMinor, later.remaining.owedOnInvoicesMinor, later.remaining.notYetBilledMinor], [30000, 0, 230000]);
  assert.equal(later.instalments.rows.every((r: any) => r.status === "PAID" || r.status === "UPCOMING"), true);
});

test("the proposal is gated and private: the app flag, a live link, the right tenant; a withdrawn or superseded proposal is not shown; a plan revision marks it stale", async () => {
  const s = await buildSite(w, { label: "g01prop2" }); const dr = who.dentist(s.orgId), billing = bill(s.orgId);
  ok(await w.call(who.admin(s.orgId), "PUT", "/v1/config/fee-schedule", { currency: "EGP", pricesMinor: { "KD-EXAM": 30000, "KD-SCALE": 20000 } }));
  ok(await w.call(dr, "POST", "/v1/plans", { planId: "pa", patientRef: s.patient, items: [{ id: "a", procedureCode: "KD-EXAM", phase: 1 }, { id: "b", procedureCode: "KD-SCALE", phase: 2 }] })); ok(await w.call(dr, "POST", "/v1/plans/pa/present", {}));
  ok(await w.call(billing, "POST", "/v1/plans/pa/quotations", { quotationId: "q1" }));
  const notes = { a: { explanation: "Check." }, b: { explanation: "Cleaning." } };
  ok(await w.call(dr, "POST", "/v1/plans/pa/passport-proposals", { proposalId: "pr1", quotationId: "q1", items: notes }));
  const ask = (o: string, user: string) => w.call(svc(o), "POST", "/v1/service/passport-proposal", { patientRef: s.patient, kiorlyUserRef: user });
  assert.equal((await ask(s.orgId, "kx-u")).body.code, "FEATURE_DISABLED", "the patient app flag is off by default");
  await link(s.orgId, s.patient, "kx-u");
  assert.equal((await ask(s.orgId, "kx-other")).body.code, "NOT_LINKED", "an account that is not linked sees nothing");
  assert.equal(ok(await ask(s.orgId, "kx-u")).proposals.length, 1);
  assert.equal((await w.call(who.viewer(s.orgId), "POST", "/v1/service/passport-proposal", { patientRef: s.patient, kiorlyUserRef: "kx-u" })).status, 403, "a staff token is not the platform");
  const other = await buildSite(w, { label: "g01prop3" });
  assert.equal((await w.call(who.dentist(other.orgId), "GET", "/v1/plans/pa/passport-proposal")).status, 404, "another practice does not see it");
  // a newer proposal supersedes the open one; only one is open
  const second = ok(await w.call(dr, "POST", "/v1/plans/pa/passport-proposals", { proposalId: "pr2", quotationId: "q1", items: { a: { explanation: "Check, revised." }, b: notes.b } }));
  assert.equal(second.state, "ISSUED");
  const shown = ok(await ask(s.orgId, "kx-u")).proposals; assert.equal(shown.length, 1); assert.equal(shown[0].services[0].explanation, "Check, revised.");
  assert.deepEqual((await w.db.system((c) => c.query("select id, state from vertical_records where org_id=$1 and kind='passport_proposal' order by id", [s.orgId]))).rows.map((r: any) => [r.id, r.state]), [["pr1", "SUPERSEDED"], ["pr2", "ISSUED"]]);
  // the plan changes after the proposal: the patient is told it is out of date, not shown a price that no longer applies as current
  ok(await w.call(dr, "POST", "/v1/plans/pa/items/b/status", { status: "CANCELLED", reason: "revised" }));
  assert.equal(ok(await ask(s.orgId, "kx-u")).proposals[0].stale, true);
  // withdrawn: the patient sees nothing; the record stays
  ok(await w.call(dr, "POST", "/v1/passport-proposals/pr2/withdraw", {}));
  assert.deepEqual(ok(await ask(s.orgId, "kx-u")).proposals, []);
  assert.equal((await w.call(dr, "POST", "/v1/passport-proposals/pr2/withdraw", {})).body.code, "INVALID_TRANSITION");
  assert.equal((await w.call(dr, "POST", "/v1/plans/pa/passport-proposals", { proposalId: "pr3", quotationId: "q1", items: { a: notes.a } })).body.code, "QUOTE_STALE", "a quotation of an older plan state cannot be turned into a proposal");
});

test("rejected alternative: with two options presented, accepting one declines the other and the patient is shown only the accepted option's proposal", async () => {
  const s = await buildSite(w, { label: "g01prop4" }); const dr = who.dentist(s.orgId), billing = bill(s.orgId);
  ok(await w.call(who.admin(s.orgId), "PUT", "/v1/config/fee-schedule", { currency: "EGP", pricesMinor: { "KD-FILL-COMP": 80000, "KD-CROWN": 150000 } }));
  ok(await w.call(dr, "POST", "/v1/plans", { planId: "oa", patientRef: s.patient, items: [{ id: "i1", procedureCode: "KD-FILL-COMP", phase: 1, tooth: 16, surfaces: ["O"] }] }));
  ok(await w.call(dr, "POST", "/v1/plans/oa/options", { planId: "ob", items: [{ id: "i1", procedureCode: "KD-CROWN", phase: 1, tooth: 16 }] }));
  for (const [plan, quotation] of [["oa", "qa"], ["ob", "qb"]] as const) {
    ok(await w.call(dr, "POST", `/v1/plans/${plan}/present`, {})); ok(await w.call(billing, "POST", `/v1/plans/${plan}/quotations`, { quotationId: quotation }));
    ok(await w.call(dr, "POST", `/v1/plans/${plan}/passport-proposals`, { proposalId: `pr-${plan}`, quotationId: quotation, items: { i1: { explanation: plan === "oa" ? "A filling." : "A crown." } } }));
  }
  await link(s.orgId, s.patient, "kx-alt");
  const both = ok(await w.call(svc(s.orgId), "POST", "/v1/service/passport-proposal", { patientRef: s.patient, kiorlyUserRef: "kx-alt" })).proposals; assert.equal(both.length, 2, "both options are on offer while undecided");
  await giveConsent(w, s.orgId, s.patient, "c-alt"); ok(await w.call(dr, "POST", "/v1/plans/ob/accept", { by: "PATIENT", consentRef: "c-alt" }));
  const after_ = ok(await w.call(svc(s.orgId), "POST", "/v1/service/passport-proposal", { patientRef: s.patient, kiorlyUserRef: "kx-alt" })).proposals;
  assert.deepEqual(after_.map((p: any) => [p.proposalId, p.state]), [["pr-ob", "ACCEPTED"]], "the declined alternative is gone from the patient's view");
  assert.equal(ok(await w.call(dr, "GET", "/v1/plans/oa/passport-proposal")).proposal.stale, true, "staff still see the declined option, marked out of date");
});
