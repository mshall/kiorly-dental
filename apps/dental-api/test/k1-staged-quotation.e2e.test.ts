// Depth Master 12.1 deep acceptance test, Dental (slice K1; T13 and T21 evidence). Real PostgreSQL, real HTTP API, synthetic data only.
// A staged quotation is edited after a partial payment and while a lab case is late: the approved history is kept, only amounts that are still open are
// recalculated (an item already invoiced or paid keeps the amount that was quoted and billed), and the patient sees the remaining stages.
import test, { after, before } from "node:test";
import assert from "node:assert/strict";
import { buildSite, createWorld, giveConsent, iso, ok, who } from "./helpers.ts";
import type { Site, World } from "./helpers.ts";

let w: World; let S: Site;
before(async () => { w = await createWorld(); S = await buildSite(w, { label: "k1q" }); });
after(async () => { await w.close(); });

test("staged quotation edited after a partial payment and a late lab case: history kept, billed amounts locked, open amounts recalculated, patient sees the remaining stages", async () => {
  const dr = who.dentist(S.orgId), adm = who.admin(S.orgId), lab = who.assistant(S.orgId);
  const bill = { ...who.viewer(S.orgId), userId: "bill-1", permissions: ["dental.view", "dental.billing.view", "dental.billing.manage"] };
  const fd = { ...who.viewer(S.orgId), userId: "fd-1", permissions: ["dental.view", "dental.front_desk"] };
  ok(await w.call(adm, "PUT", "/v1/config/fee-schedule", { currency: "EGP", pricesMinor: { "KD-EXAM": 30000, "KD-FILL-COMP": 80000 } }));
  ok(await w.call(dr, "POST", "/v1/plans", { planId: "p", patientRef: S.patient, items: [
    { id: "i1", procedureCode: "KD-EXAM", phase: 1 },
    { id: "i2", procedureCode: "KD-FILL-COMP", phase: 2, tooth: 16, surfaces: ["O"], dependsOn: ["i1"], note: "internal remark" },
    { id: "i3", procedureCode: "KD-FILL-COMP", phase: 3, tooth: 26, surfaces: ["O"], dependsOn: ["i1"] }] }));
  ok(await w.call(dr, "POST", "/v1/plans/p/present", {})); await giveConsent(w, S.orgId, S.patient, "c1"); ok(await w.call(dr, "POST", "/v1/plans/p/accept", { by: "PATIENT", consentRef: "c1" }));

  // 1. the first quotation is approved by the patient
  const q1 = ok(await w.call(bill, "POST", "/v1/plans/p/quotations", { quotationId: "q1" }));
  assert.equal(q1.totalMinor, 190000);
  const accepted = ok(await w.call(fd, "POST", "/v1/quotations/q1/decision", { decision: "ACCEPT", by: "PATIENT", signerName: "Test Person" }));
  assert.equal(accepted.status, "ACCEPTED");

  // 2. stage 1 is done and invoiced; the patient pays part of it
  ok(await w.call(dr, "POST", "/v1/exams", { examId: "e1", patientRef: S.patient, dentition: "PERMANENT" })); ok(await w.call(dr, "PUT", "/v1/exams/e1/teeth/16", { findings: [{ condition: "CARIES", surfaces: ["O"] }] })); ok(await w.call(dr, "POST", "/v1/exams/e1/sign", {}));
  ok(await w.call(dr, "POST", "/v1/plans/p/items/i1/session", {}));
  const inv = ok(await w.call(bill, "POST", "/v1/invoices", { invoiceId: "inv1", patientRef: S.patient, planId: "p", itemIds: ["i1"], extraLines: [] })); ok(await w.call(bill, "POST", "/v1/invoices/inv1/issue", {}));
  const part = ok(await w.call(bill, "POST", "/v1/invoices/inv1/payments", { amountMinor: 10000, method: "CASH" }));
  assert.equal(inv.totalMinor, 30000); assert.equal(part.state, "PARTIALLY_PAID"); assert.equal(part.balanceMinor, 20000);

  // 3. the crown for tooth 16 is late at the laboratory
  const wo = ok(await w.call(lab, "POST", "/v1/work-orders", { workOrderId: "wo1", patientRef: S.patient, vendor: { kind: "EXTERNAL", vendorId: "lab-9" }, impression: { kind: "PHYSICAL" }, dueAt: iso("09", "00", "2027-02-12"), items: [{ type: "CROWN", teeth: [16], material: "ZIRCONIA", shade: "A2" }] }));
  assert.equal(wo.workOrder.lifecycle.state, "DRAFT");
  ok(await w.call(lab, "POST", "/v1/work-orders/wo1/disinfect", { agent: "agent-x" }));
  for (const e of ["send", "vendor_accept", "start_production"]) ok(await w.call(lab, "POST", `/v1/work-orders/wo1/events/${e}`, {}));
  assert.equal(ok(await w.call(lab, "GET", "/v1/work-orders/wo1/overview")).overdue, false, "on time before the due date");
  w.clock.t = Date.parse("2027-02-14T09:00:00Z");
  const late = ok(await w.call(lab, "GET", "/v1/work-orders/wo1/overview")); assert.equal(late.overdue, true); assert.equal(late.state, "IN_PRODUCTION");
  const wl = ok(await w.call(lab, "GET", "/v1/work-orders")); assert.ok(JSON.stringify(wl).includes("wo1"), "the late case is on the lab worklist");

  // 4. the practice raises its prices and the patient defers the last stage; the quotation is edited
  ok(await w.call(adm, "PUT", "/v1/config/fee-schedule", { currency: "EGP", pricesMinor: { "KD-EXAM": 35000, "KD-FILL-COMP": 90000 } }));
  ok(await w.call(dr, "POST", "/v1/plans/p/items/i3/status", { status: "DEFERRED", reason: "patient asked to wait" }));
  assert.equal((await w.call(dr, "POST", "/v1/plans/p/quotations", { quotationId: "qx", discounts: { i2: 100 } })).status, 403, "a discount needs billing rights");
  assert.equal((await w.call(bill, "POST", "/v1/plans/p/quotations", { quotationId: "qy", discounts: { i1: 5000 } })).body.code, "QUOTE_DISCOUNT_INVALID", "an already billed amount cannot be discounted away through a new quotation");
  const q2 = ok(await w.call(bill, "POST", "/v1/plans/p/quotations", { quotationId: "q2" }));
  const line = (q: any, id: string) => q.lines.find((l: any) => l.itemId === id);
  assert.equal(line(q2, "i1").totalMinor, 30000, "billed and part-paid: stays at the quoted and invoiced amount, not today's 35000");
  assert.equal(line(q2, "i2").totalMinor, 90000, "still open: recalculated from the current price list");
  assert.equal(q2.totalMinor, 210000); assert.equal(q2.version, 2);
  assert.equal(line(q2, "i1").totalMinor, inv.totalMinor, "the quotation and the invoice agree on the billed stage");

  // 5. approved history is kept, unchanged
  const list = ok(await w.call(bill, "GET", "/v1/plans/p/quotations")).quotations;
  const old = list.find((q: any) => q.id === "q1");
  assert.equal(old.status, "SUPERSEDED"); assert.equal(old.totalMinor, 190000); assert.equal(old.decision.signedBy, "PATIENT"); assert.equal(old.digest, q1.digest, "content digest of the approved version is unchanged");
  assert.deepEqual(old.lines, q1.lines);
  await assert.rejects(w.db.pool.query("update quotations set total_minor=1 where org_id=$1 and id='q1'", [S.orgId]), /immutable/);

  // 6. the patient sees the remaining stages in the app (linked account, flag gated), without internal notes
  const svc = { userId: "kiorly-platform", orgId: S.orgId, role: "SERVICE" as const, permissions: ["dental.patient_service"] };
  ok(await w.call(who.kiorly(S.orgId), "PUT", `/v1/admin/organizations/${S.orgId}/flags`, { flags: { "dental.patient_app": true }, gateEvidence: { "dental.patient_app": "COUNSEL-REF" } }));
  const code = ok(await w.call(fd, "POST", `/v1/patients/${S.patient}/link-code`, {})).code; ok(await w.call(svc, "POST", "/v1/service/link/redeem", { code, kiorexUserRef: "kx-user-1" }));
  const home = ok(await w.call(svc, "POST", "/v1/service/patient-home", { patientRef: S.patient, kiorexUserRef: "kx-user-1" }));
  const view = home.plans[0]; const items = view.phases.flatMap((p: any) => p.items);
  assert.deepEqual(items.map((i: any) => [i.id, i.status]), [["i1", "DONE"], ["i2", "PLANNED"], ["i3", "DEFERRED"]], "done, next and deferred stages are all visible");
  assert.equal(items[0].priceMinor, 30000, "the billed stage shows its billed amount"); assert.equal(items[1].priceMinor, 90000); assert.equal(view.totalMinor, 210000);
  assert.ok(!JSON.stringify(home).includes("internal remark"));
  assert.equal(view.totalMinor, q2.totalMinor, "the patient total equals the current quotation");

  // 7. K1-DE-02: the patient sees total, paid and remaining on the account, the same figures as the invoice, with Arabic and English labels
  assert.deepEqual([view.account.totalMinor, view.account.paidMinor, view.account.remainingMinor], [inv.totalMinor, part.paidMinor, part.balanceMinor], "same figures as the invoice");
  assert.deepEqual([view.account.totalMinor, view.account.paidMinor, view.account.remainingMinor], [30000, 10000, 20000]);
  assert.equal(view.account.currency, "EGP"); assert.equal(view.account.labels.en.remaining, "Remaining balance"); assert.match(view.account.labels.ar.remaining, /المتبقي/);
  ok(await w.call(bill, "POST", "/v1/invoices/inv1/payments", { amountMinor: 20000, method: "CASH" }));
  const paid = ok(await w.call(svc, "POST", "/v1/service/patient-home", { patientRef: S.patient, kiorexUserRef: "kx-user-1" })).plans[0].account;
  assert.deepEqual([paid.totalMinor, paid.paidMinor, paid.remainingMinor], [30000, 30000, 0], "fully paid shows nothing remaining");
  assert.deepEqual(Object.keys(paid).sort(), ["currency", "labels", "paidMinor", "remainingMinor", "totalMinor"], "no other invoice data is shared");
});
