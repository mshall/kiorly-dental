// V4.2: financial quotations, material traceability, command center read models, business action center and registration policy. Negative, concurrency
// (real PostgreSQL) and database-integrity cases; the figures are checked against the very records they are computed from.
import test, { after, before } from "node:test";
import assert from "node:assert/strict";
import { buildSite, createWorld, giveConsent, ok, who } from "./helpers.ts";
import type { Site, World } from "./helpers.ts";

let w: World; let S: Site; let T: Site;
before(async () => { w = await createWorld(); S = await buildSite(w, { label: "v42a" }); T = await buildSite(w, { label: "v42b" }); });
after(async () => { await w.close(); });

const dr = () => who.dentist(S.orgId);
const adm = () => ({ ...who.admin(S.orgId), permissions: ["dental.view", "dental.admin", "dental.billing.view", "dental.assist", "dental.sterilization.manage"] });
const bill = () => ({ ...who.viewer(S.orgId), userId: "bill-1", permissions: ["dental.view", "dental.billing.view", "dental.billing.manage"] });
const fd = () => ({ ...who.viewer(S.orgId), userId: "fd-1", permissions: ["dental.view", "dental.front_desk"] });
const plain = () => who.viewer(S.orgId);
const nameOf = (n: string) => ({ fullName: n, locale: "en", messagingOptIn: false });
const prices = () => ({ currency: "EGP", pricesMinor: { "KD-EXAM": 30000, "KD-FILL-COMP": 80000 } });

async function plan(id: string, items: object[] = [{ id: "i1", procedureCode: "KD-EXAM", phase: 1 }, { id: "i2", procedureCode: "KD-FILL-COMP", phase: 2, tooth: 16, surfaces: ["O"] }], patientRef = "pt1") {
  ok(await w.call(dr(), "POST", "/v1/plans", { planId: id, patientRef, items }));
}

test("setup: fee schedule", async () => { ok(await w.call(who.admin(S.orgId), "PUT", "/v1/config/fee-schedule", prices())); });

test("quotation: priced from the fee schedule, versioned, immutable; the money decision is separate from plan acceptance and consent", async () => {
  await plan("q-plan");
  const q = ok(await w.call(dr(), "POST", "/v1/plans/q-plan/quotations", { quotationId: "q1" }));
  assert.equal(q.totalMinor, 110000); assert.equal(q.version, 1); assert.equal(q.status, "ISSUED"); assert.equal(q.currency, "EGP");
  const decided = ok(await w.call(fd(), "POST", "/v1/quotations/q1/decision", { decision: "ACCEPT", by: "PATIENT", signerName: "Test Person" }));
  assert.equal(decided.status, "ACCEPTED");
  const p = ok(await w.call(dr(), "GET", "/v1/plans/q-plan"));
  assert.equal(p.plan.clinical.state, "DRAFT", "a money decision does not accept the plan");
  assert.equal(p.plan.acceptance, null); assert.deepEqual(p.plan.items.map((i: any) => i.consentRef), [undefined, undefined], "and gives no consent");
  const q2 = ok(await w.call(bill(), "POST", "/v1/plans/q-plan/quotations", { quotationId: "q2", discounts: { i1: 5000 }, validDays: 5 }));
  assert.equal(q2.version, 2); assert.equal(q2.totalMinor, 105000);
  const list = ok(await w.call(plain(), "GET", "/v1/plans/q-plan/quotations")).quotations;
  assert.deepEqual(list.map((x: any) => [x.version, x.status]), [[2, "ISSUED"], [1, "SUPERSEDED"]]);
  assert.equal((await w.call(fd(), "POST", "/v1/quotations/q1/decision", { decision: "DECLINE", by: "PATIENT", signerName: "Test" })).status, 409, "a superseded quotation takes no decision");
});

test("quotation: refusals (unpriced item, discount without billing rights, stale plan, expiry, minor without guardian, no permission, other tenant)", async () => {
  await plan("q-np", [{ id: "x", procedureCode: "KD-SCALE", phase: 1 }]);
  assert.equal((await w.call(dr(), "POST", "/v1/plans/q-np/quotations", { quotationId: "qn" })).body.code, "QUOTE_PRICE_MISSING");
  await plan("q-d");
  assert.equal((await w.call(dr(), "POST", "/v1/plans/q-d/quotations", { quotationId: "qd", discounts: { i1: 100 } })).status, 403);
  assert.equal((await w.call(bill(), "POST", "/v1/plans/q-d/quotations", { quotationId: "qd", discounts: { i1: 30001 } })).body.code, "QUOTE_DISCOUNT_INVALID");
  ok(await w.call(dr(), "POST", "/v1/plans/q-d/quotations", { quotationId: "qd" }));
  assert.equal((await w.call(plain(), "POST", "/v1/quotations/qd/decision", { decision: "ACCEPT", by: "PATIENT", signerName: "T" })).status, 403);
  assert.equal((await w.call(who.dentist(T.orgId), "POST", "/v1/quotations/qd/decision", { decision: "ACCEPT", by: "PATIENT", signerName: "T" })).status, 404);
  assert.equal((await w.call(fd(), "POST", "/v1/quotations/qd/decision", { decision: "ACCEPT", by: "PATIENT" })).status, 400, "the signer is named");
  await w.db.system((c) => c.query("update plans set plan = jsonb_set(plan, '{items,0,tooth}', '11') where org_id=$1 and id='q-d'", [S.orgId]));
  assert.equal((await w.call(fd(), "POST", "/v1/quotations/qd/decision", { decision: "ACCEPT", by: "PATIENT", signerName: "T" })).body.code, "QUOTE_STALE");
  await plan("q-kid", undefined, "kid1");
  ok(await w.call(dr(), "POST", "/v1/plans/q-kid/quotations", { quotationId: "qk", validDays: 1 }));
  assert.equal((await w.call(fd(), "POST", "/v1/quotations/qk/decision", { decision: "ACCEPT", by: "PATIENT", signerName: "Kid" })).body.code, "GUARDIAN_REQUIRED");
  const t = w.clock.t; w.clock.t = t + 3 * 86_400_000;
  assert.equal((await w.call(fd(), "POST", "/v1/quotations/qk/decision", { decision: "ACCEPT", by: "GUARDIAN", signerName: "Parent" })).body.code, "QUOTE_EXPIRED");
  w.clock.t = t;
});

test("quotation concurrency: parallel quoting never leaves two open versions; parallel decisions record exactly one; the database refuses a content change", async () => {
  await plan("q-race");
  const made = await Promise.all(Array.from({ length: 5 }, (_, i) => w.call(dr(), "POST", "/v1/plans/q-race/quotations", { quotationId: `qr${i}` }, { key: `qr-key-${i}-0000` })));
  assert.ok(made.every((r) => r.status === 200), JSON.stringify(made.map((r) => r.body)));
  const rows = (await w.db.system((c) => c.query("select version, status from quotations where org_id=$1 and plan_id='q-race' order by version", [S.orgId]))).rows;
  assert.deepEqual(rows.map((r) => r.version), [1, 2, 3, 4, 5]); assert.equal(rows.filter((r) => r.status === "ISSUED").length, 1);
  const open = (await w.db.system((c) => c.query("select id from quotations where org_id=$1 and plan_id='q-race' and status='ISSUED'", [S.orgId]))).rows[0].id as string;
  const dec = await Promise.all((["ACCEPT", "DECLINE", "ACCEPT", "DECLINE"] as const).map((d, i) => w.call(fd(), "POST", `/v1/quotations/${open}/decision`, { decision: d, by: "PATIENT", signerName: "T" }, { key: `dec-key-${i}-000` })));
  assert.equal(dec.filter((r) => r.status === 200).length, 1, JSON.stringify(dec.map((r) => r.body)));
  await assert.rejects(w.db.pool.query("update quotations set total_minor=1 where org_id=$1 and id=$2", [S.orgId, open]), /immutable/);
  await assert.rejects(w.db.pool.query("delete from quotations where org_id=$1 and id=$2", [S.orgId, open]), /never deleted/);
  await assert.rejects(w.db.tenant(S.orgId, (c) => c.query("delete from quotations")), /permission denied|BAD_REQUEST/);
});

const lot = (id: string, over: object = {}) => ({ lotId: id, kind: "RESTORATIVE", name: "Composite A2", manufacturer: "Maker", reference: `REF-${id}`, lot: `L-${id}`, expiry: "2028-01-31", unitCostMinor: 5000, qty: 2, ...over });

test("materials: receive, use on a patient item, trace by lot; refusals for expired, recalled, over-use, wrong patient, no permission", async () => {
  assert.equal((await w.call(adm(), "POST", "/v1/material-lots", lot("old", { expiry: "2020-01-01" }))).body.code, "LOT_EXPIRED");
  assert.equal((await w.call(plain(), "POST", "/v1/material-lots", lot("m1"))).status, 403);
  ok(await w.call(adm(), "POST", "/v1/material-lots", lot("m1")));
  await plan("m-plan");
  assert.equal((await w.call(dr(), "POST", "/v1/material-usages", { usageId: "u0", lotId: "m1", patientRef: "kid1", planId: "m-plan", itemId: "i2" })).status, 400, "the plan is another patient's");
  const u = ok(await w.call(dr(), "POST", "/v1/material-usages", { usageId: "u1", lotId: "m1", patientRef: "pt1", planId: "m-plan", itemId: "i2" }));
  assert.equal(u.remaining, 1); assert.equal(u.tooth, 16);
  assert.equal((await w.call(dr(), "POST", "/v1/material-usages", { usageId: "u2", lotId: "m1", patientRef: "pt1", qty: 2 })).body.code, "LOT_EXHAUSTED");
  assert.equal(ok(await w.call(plain(), "GET", "/v1/material-lots")).lots.find((l: any) => l.id === "m1").unitCostMinor, undefined, "cost is hidden without billing access");
  const trace = ok(await w.call(adm(), "GET", "/v1/material-lots/m1/trace"));
  assert.deepEqual(trace.uses.map((x: any) => x.patientRef), ["pt1"]);
  ok(await w.call(adm(), "POST", "/v1/material-lots/m1/recall", { reason: "manufacturer notice 7" }));
  assert.equal((await w.call(dr(), "POST", "/v1/material-usages", { usageId: "u3", lotId: "m1", patientRef: "pt1" })).body.code, "LOT_RECALLED");
  assert.equal((await w.call(adm(), "POST", "/v1/material-lots/m1/recall", { reason: "again" })).status, 409);
  const mine = ok(await w.call(plain(), "GET", "/v1/patients/pt1/materials")).uses;
  assert.equal(mine.find((x: any) => x.usageId === "u1").recalled, true);
});

test("materials concurrency and database backstops: two chairs and the last unit; the database refuses what the application would", async () => {
  ok(await w.call(adm(), "POST", "/v1/material-lots", lot("m2", { qty: 1 })));
  const r = await Promise.all([0, 1, 2, 3].map((i) => w.call(dr(), "POST", "/v1/material-usages", { usageId: `race-${i}`, lotId: "m2", patientRef: "pt1" }, { key: `race-key-${i}-00` })));
  assert.equal(r.filter((x) => x.status === 200).length, 1, JSON.stringify(r.map((x) => x.body)));
  const ins = (lotId: string) => w.db.pool.query("insert into material_usages(org_id,id,lot_id,patient_ref,qty,currency,used_by,used_at) values($1,'raw',$2,'pt1',1,'EGP','x',now())", [S.orgId, lotId]);
  await assert.rejects(ins("m2"), /received quantity/); await assert.rejects(ins("m1"), /recalled/);
  await assert.rejects(w.db.pool.query("update material_usages set qty=9 where org_id=$1", [S.orgId]), /append-only/);
  await assert.rejects(w.db.pool.query("update material_lots set unit_cost_minor=1 where org_id=$1 and id='m2'", [S.orgId]), /immutable/);
  await assert.rejects(w.db.pool.query("update material_lots set status='ACTIVE' where org_id=$1 and id='m1'", [S.orgId]), /cannot be undone/);
});

test("command center: actual figures reconcile with their drill-down; unknown cost stays unknown; permissions and period are enforced", async () => {
  await plan("cc-plan");
  await giveConsent(w, S.orgId, "pt1", "cc-consent", { planId: "cc-plan" });
  ok(await w.call(dr(), "POST", "/v1/plans/cc-plan/present", {})); ok(await w.call(dr(), "POST", "/v1/plans/cc-plan/accept", { by: "PATIENT", consentRef: "cc-consent" }));
  ok(await w.call(bill(), "POST", "/v1/invoices", { invoiceId: "cc-inv", patientRef: "pt1", planId: "cc-plan", itemIds: ["i2"] }));
  ok(await w.call(bill(), "POST", "/v1/invoices/cc-inv/issue", {}));
  ok(await w.call(bill(), "POST", "/v1/invoices/cc-inv/payments", { amountMinor: 30000, method: "CASH" }));
  const day = { from: "2027-02-01", to: "2027-02-28" };
  const get = async () => ok(await w.call(adm(), "GET", `/v1/command-center?from=${day.from}&to=${day.to}`));
  let cc = await get();
  const m = (id: string) => cc.metrics.find((x: any) => x.id === id);
  assert.equal(m("revenue.booked").value, 80000); assert.equal(m("cash.collected").value, 30000); assert.equal(m("ar.outstanding").value, 50000);
  for (const x of cc.metrics) { assert.ok(x.formula.en && x.formula.ar && x.source && x.basis && typeof x.estimated === "boolean", `${x.id} states its basis`); }
  assert.equal(cc.currency, "EGP"); assert.ok(cc.asOf);
  assert.equal(m("margin.gross").value, null, "no recorded cost: margin is unknown, not 80000"); assert.equal(m("margin.gross").completenessBps, 0);
  assert.equal(m("pipeline.unbilled").estimated, true); assert.equal(m("pipeline.unbilled").value, 30000, "the exam of cc-plan is accepted and not invoiced");
  for (const id of ["revenue.booked", "cash.collected", "ar.outstanding", "pipeline.unbilled", "margin.gross"]) {
    const d = ok(await w.call(adm(), "GET", `/v1/command-center/metrics/${id}?from=${day.from}&to=${day.to}`));
    const total = d.rows.reduce((a: number, r: any) => a + (r.amountMinor ?? 0), 0);
    if (m(id).value !== null) assert.equal(total, m(id).value, `${id} drill-down sums to the figure`);
  }
  ok(await w.call(adm(), "POST", "/v1/material-lots", lot("cc", { unitCostMinor: 12000 })));
  ok(await w.call(dr(), "POST", "/v1/material-usages", { usageId: "cc-use", lotId: "cc", patientRef: "pt1", planId: "cc-plan", itemId: "i2" }));
  ok(await w.call(bill(), "POST", "/v1/case-costs", { costId: "c1", planId: "cc-plan", itemId: "i2", costMinor: 20000 }));
  assert.equal((await w.call(bill(), "POST", "/v1/case-costs", { costId: "c2", planId: "cc-plan", itemId: "i2", costMinor: -30000, reason: "over" })).status, 400);
  cc = await get();
  assert.equal(m("margin.gross").value, 80000 - 12000 - 20000); assert.equal(m("margin.gross").completenessBps, 10000);
  assert.equal(cc.profitability.find((p: any) => p.code === "KD-FILL-COMP").marginMinor, 48000);
  assert.equal((await w.call(plain(), "GET", "/v1/command-center")).status, 403);
  assert.equal((await w.call(adm(), "GET", "/v1/command-center?from=2027-03-01&to=2027-02-01")).status, 400);
  assert.equal((await w.call(adm(), "GET", "/v1/command-center/metrics/nope")).status, 404);
  const other = ok(await w.call(who.admin(T.orgId), "GET", `/v1/command-center?from=${day.from}&to=${day.to}`));
  assert.equal(other.metrics.find((x: any) => x.id === "revenue.booked").value, 0, "another practice sees none of it");
});

test("action center: detected from records, worked by a person, verified only when the problem is gone; reopened otherwise; permissions and history", async () => {
  ok(await w.call(adm(), "POST", "/v1/material-lots", lot("soon", { expiry: "2027-02-20", qty: 3 })));
  const t = w.clock.t; w.clock.t = Date.parse("2027-04-10T08:00:00.000Z"); // the cc invoice is more than 30 days old and still open
  try {
    ok(await w.call(adm(), "POST", "/v1/actions/scan", {}));
    let list = ok(await w.call(adm(), "GET", "/v1/actions")).actions;
    const inv = list.find((a: any) => a.id === "INVOICE_OVERDUE:cc-inv"); assert.ok(inv, JSON.stringify(list.map((a: any) => a.id))); assert.equal(inv.impactMinor, 50000); assert.equal(inv.status, "DETECTED");
    assert.ok(list.some((a: any) => a.rule === "RECALLED_MATERIAL_PATIENT" && a.severity === "P0"));
    const asDesk = ok(await w.call(fd(), "GET", "/v1/actions")).actions;
    assert.ok(!asDesk.some((a: any) => a.category === "financial"), "the front desk does not see money problems");
    assert.equal((await w.call(fd(), "POST", "/v1/actions/move", { actionId: inv.id, to: "ASSIGNED", assignedTo: "x" })).status, 403);
    assert.equal((await w.call(plain(), "POST", "/v1/actions/move", { actionId: inv.id, to: "ASSIGNED", assignedTo: "x" })).status, 403);
    assert.equal((await w.call(adm(), "POST", "/v1/actions/move", { actionId: inv.id, to: "COMPLETED", note: "n" })).status, 409, "not startable from DETECTED");
    ok(await w.call(adm(), "POST", "/v1/actions/move", { actionId: inv.id, to: "ASSIGNED", assignedTo: "bill-1" }));
    ok(await w.call(adm(), "POST", "/v1/actions/move", { actionId: inv.id, to: "IN_PROGRESS" }));
    assert.equal((await w.call(adm(), "POST", "/v1/actions/move", { actionId: inv.id, to: "COMPLETED" })).body.code, "REASON_REQUIRED");
    ok(await w.call(adm(), "POST", "/v1/actions/move", { actionId: inv.id, to: "COMPLETED", note: "called the patient" }));
    ok(await w.call(adm(), "POST", "/v1/actions/scan", {}));
    list = ok(await w.call(adm(), "GET", "/v1/actions")).actions;
    assert.equal(list.find((a: any) => a.id === inv.id).status, "REOPENED", "still owed: saying it is done does not close it");
    ok(await w.call(adm(), "POST", "/v1/actions/move", { actionId: inv.id, to: "ASSIGNED", assignedTo: "bill-1" }));
    ok(await w.call(adm(), "POST", "/v1/actions/move", { actionId: inv.id, to: "IN_PROGRESS" }));
    ok(await w.call(bill(), "POST", "/v1/invoices/cc-inv/payments", { amountMinor: 50000, method: "CASH" }));
    ok(await w.call(adm(), "POST", "/v1/actions/scan", {}));
    list = ok(await w.call(adm(), "GET", "/v1/actions")).actions;
    assert.equal(list.find((a: any) => a.id === inv.id).status, "VERIFIED");
    const h = ok(await w.call(adm(), "GET", `/v1/actions/history?actionId=${encodeURIComponent(inv.id)}`)).events;
    assert.deepEqual(h.map((e: any) => e.to).slice(-4), ["ASSIGNED", "IN_PROGRESS", "COMPLETED", "VERIFIED"]);
    const p0 = list.find((a: any) => a.rule === "RECALLED_MATERIAL_PATIENT");
    assert.equal((await w.call(fd(), "POST", "/v1/actions/move", { actionId: p0.id, to: "DISMISSED", note: "n" })).status, 403, "only an administrator dismisses a P0");
    assert.equal((await w.call(adm(), "POST", "/v1/actions/move", { actionId: p0.id, to: "DISMISSED" })).body.code, "REASON_REQUIRED");
    await assert.rejects(w.db.pool.query("delete from action_events where org_id=$1", [S.orgId]), /append-only/);
  } finally { w.clock.t = t; }
});

test("action scans in parallel insert each problem once", async () => {
  const U = await buildSite(w, { label: "v42c" }); const a = { ...who.admin(U.orgId), permissions: ["dental.view", "dental.admin", "dental.assist"] };
  ok(await w.call(a, "POST", "/v1/material-lots", lot("z", { expiry: "2027-02-12" })));
  const r = await Promise.all([0, 1, 2, 3, 4].map((i) => w.call(a, "POST", "/v1/actions/scan", {}, { key: `scan-key-${i}-000` })));
  assert.ok(r.every((x) => x.status === 200), JSON.stringify(r.map((x) => x.body)));
  assert.equal(Number((await w.db.system((c) => c.query("select count(*) n from action_items where org_id=$1", [U.orgId]))).rows[0].n), 1);
  assert.equal(Number((await w.db.system((c) => c.query("select count(*) n from action_events where org_id=$1", [U.orgId]))).rows[0].n), 1);
});

test("registration policy on intake: no mandatory phone or national id; named by default; stricter and emergency modes; the host owns registration in an integrated department", async () => {
  const reg = (ref: string, extra: object) => w.call(dr(), "POST", "/v1/patients", { patientRef: ref, dob: "1990-01-01", ...extra });
  assert.equal((await reg("r1", {})).body.code, "REGISTRATION_INCOMPLETE");
  assert.equal(ok(await reg("r2", { profile: nameOf("No Phone") })).completeness.level, "NONE", "quick registration: a name is enough");
  assert.equal((await reg("r3", { workflow: "standard", profile: nameOf("Std") })).body.code, "REGISTRATION_INCOMPLETE", "standard asks for a mobile or an attested reason");
  ok(await reg("r3", { workflow: "standard", profile: nameOf("Std"), noMobileReason: "PATIENT_HAS_NONE" }));
  const e = ok(await reg("r4", { workflow: "emergency" })); assert.equal(e.completeness.provisional, true);
  assert.equal((await reg("r5", { workflow: "guardian_dependent", profile: nameOf("Dep") })).body.code, "REGISTRATION_INCOMPLETE");
  ok(await reg("r5", { workflow: "guardian_dependent", profile: nameOf("Dep"), guardianRef: "g-1", guardianRelationship: "mother" }));
  assert.equal((await reg("r6", { workflow: "anything", profile: nameOf("X") })).status, 400);
  const I = await buildSite(w, { label: "v42i", structure: "INTEGRATED_DEPARTMENT" });
  ok(await w.call(who.dentist(I.orgId), "POST", "/v1/patients", { patientRef: "hostref", dob: "1990-01-01" }));
});

