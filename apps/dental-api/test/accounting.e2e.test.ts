// ADR-113: the Dental posting map (accrual view) and the second-person rule for refunds and write-offs.
import test, { after, before } from "node:test";
import assert from "node:assert/strict";
import { buildSite, createWorld, moneyUser, ok, refund, who } from "./helpers.ts";
import type { Site, World } from "./helpers.ts";

let w: World;
before(async () => { w = await createWorld(); });
after(async () => { await w.close(); });

const ask = (S: Site) => moneyUser(S.orgId, "ask-1"), second = (S: Site) => moneyUser(S.orgId, "ok-2");
const configure = (S: Site, value: Record<string, unknown>) => w.call(who.admin(S.orgId), "PUT", "/v1/config/dental/ORGANIZATION", { value, reason: "test" });
async function invoice(S: Site, id: string, unitMinor: number) {
  ok(await w.call(ask(S), "POST", "/v1/invoices", { invoiceId: id, patientRef: S.patient, extraLines: [{ code: "KD-EXAM", unitMinor }] }));
  ok(await w.call(ask(S), "POST", `/v1/invoices/${id}/issue`, {}));
}
const pay = async (S: Site, id: string, amountMinor: number) => ok(await w.call(ask(S), "POST", `/v1/invoices/${id}/payments`, { amountMinor, method: "CASH" }));
const view = async (S: Site, q = "") => ok(await w.call(ask(S), "GET", `/v1/accounting/accrual${q}`));
const net = (v: any, account: string) => { const t = v.totals.EGP?.[account]; return t ? t.debitMinor - t.creditMinor : 0; };

test("the accrual view is off until a cut-over date is set, and names the approved delivery rule", async () => {
  const S = await buildSite(w);
  const off = await view(S);
  assert.deepEqual([off.enabled, off.deliveryRule, off.deliveryRuleConfirmed, off.cutOverDate], [false, "PROCEDURE_MARKED_COMPLETED", true, null]);
  assert.equal((await configure(S, { accrualCutOverDate: "2027-02-31" })).status, 422);
});

test("revenue follows delivery, collection never creates it, money before delivery is a deposit", async () => {
  const S = await buildSite(w);
  await invoice(S, "a1", 100000); await pay(S, "a1", 30000);
  ok(await configure(S, { accrualCutOverDate: "2027-01-01" }));
  // a line with no procedure to complete is never recognised under the default rule; the money for it is a deposit
  let v = await view(S);
  assert.equal(net(v, "REVENUE"), 0); assert.equal(net(v, "CUSTOMER_DEPOSITS"), -30000); assert.equal(v.awaitingDelivery.noCompletionRecordMinor.EGP, 100000);
  // the other rule: delivered when invoiced. Nothing stored changes, only the mapping
  ok(await configure(S, { accrualCutOverDate: "2027-01-01", revenueDeliveryRule: "INVOICE_ISSUED" }));
  v = await view(S);
  assert.equal(v.deliveryRuleConfirmed, false, "the alternative rule is not the approved one");
  assert.equal(net(v, "REVENUE"), -100000); assert.equal(net(v, "RECEIVABLE"), 70000); assert.equal(net(v, "CASH"), 30000); assert.equal(net(v, "CUSTOMER_DEPOSITS"), 0);
  assert.equal(v.entries.reduce((a: number, e: any) => a + (e.debit === "REVENUE" || e.credit === "REVENUE" ? 1 : 0), 0), 1);
  // before the cut-over nothing is shown
  ok(await configure(S, { accrualCutOverDate: "2027-03-01", revenueDeliveryRule: "INVOICE_ISSUED" }));
  assert.equal((await view(S, "?from=2027-01-01&to=2027-12-31")).total, 0);
});

test("a completed procedure is what delivers revenue by default", async () => {
  const S = await buildSite(w); const dr = who.dentist(S.orgId);
  ok(await configure(S, { accrualCutOverDate: "2027-01-01" }));
  ok(await w.call(who.admin(S.orgId), "PUT", "/v1/config/fee-schedule", { currency: "EGP", pricesMinor: { "KD-SCALE": 60000 } }));
  ok(await w.call(dr, "POST", "/v1/plans", { planId: "pl1", patientRef: S.patient, items: [{ id: "i1", procedureCode: "KD-SCALE", phase: 1, sessionsPlanned: 1 }] }));
  ok(await w.call(ask(S), "POST", "/v1/invoices", { invoiceId: "c1", patientRef: S.patient, planId: "pl1", itemIds: ["i1"] }));
  ok(await w.call(ask(S), "POST", "/v1/invoices/c1/issue", {}));
  const before1 = await view(S);
  assert.equal(before1.total, 0); assert.equal(before1.awaitingDelivery.notCompletedMinor.EGP, 60000);
  await w.db.system(async (c) => { await c.query("update plans set plan = jsonb_set(jsonb_set(plan,'{items,0,status}','\"DONE\"'),'{items,0,doneAt}','\"2027-02-10T09:00:00.000Z\"') where org_id=$1 and id='pl1'", [S.orgId]); });
  const v = await view(S);
  assert.equal(net(v, "REVENUE"), -60000); assert.equal(net(v, "RECEIVABLE"), 60000);
});

test("a refund needs an approval by someone else, for exactly that refund, used once", async () => {
  const S = await buildSite(w); await invoice(S, "r1", 50000); await pay(S, "r1", 50000);
  const body = { amountMinor: 10000, method: "CASH" };
  assert.equal((await w.call(ask(S), "POST", "/v1/invoices/r1/refunds", body)).body.code, "APPROVAL_REQUIRED");
  ok(await w.call(ask(S), "POST", "/v1/money-approvals", { approvalId: "ap1", kind: "REFUND", invoiceId: "r1", ...body, reason: "returned" }));
  assert.equal((await w.call(ask(S), "POST", "/v1/invoices/r1/refunds", { ...body, approvalId: "ap1" })).body.code, "APPROVAL_REQUIRED");
  assert.equal((await w.call(ask(S), "POST", "/v1/money-approvals/ap1/decision", { approve: true })).body.code, "MAKER_CANNOT_CHECK");
  ok(await w.call(second(S), "POST", "/v1/money-approvals/ap1/decision", { approve: true }));
  assert.equal((await w.call(ask(S), "POST", "/v1/invoices/r1/refunds", { amountMinor: 20000, method: "CASH", approvalId: "ap1" })).body.code, "APPROVAL_MISMATCH");
  ok(await w.call(ask(S), "POST", "/v1/invoices/r1/refunds", { ...body, approvalId: "ap1" }));
  assert.equal((await w.call(ask(S), "POST", "/v1/invoices/r1/refunds", { ...body, approvalId: "ap1" })).body.code, "APPROVAL_USED");
  ok(await configure(S, { accrualCutOverDate: "2027-01-01", revenueDeliveryRule: "INVOICE_ISSUED" }));
  const v = await view(S);
  assert.equal(net(v, "REFUNDS_AND_RETURNS"), 10000); assert.equal(net(v, "REFUNDS_PAYABLE"), 0); assert.equal(net(v, "CASH"), 40000);
});

test("a write-off posts only on a second person's approval and clears what is owed everywhere", async () => {
  const S = await buildSite(w); await invoice(S, "w1", 40000); await pay(S, "w1", 10000);
  const req = { approvalId: "wo1", kind: "WRITE_OFF", invoiceId: "w1", amountMinor: 30000, reason: "uncollectable" };
  assert.equal((await w.call(ask(S), "POST", "/v1/money-approvals", { ...req, amountMinor: 30001 })).body.code, "WRITE_OFF_TOO_LARGE");
  ok(await w.call(ask(S), "POST", "/v1/money-approvals", req));
  assert.equal(ok(await w.call(ask(S), "GET", "/v1/invoices/w1")).balanceMinor, 30000);
  assert.equal((await w.call(ask(S), "POST", "/v1/money-approvals/wo1/decision", { approve: true })).status, 403);
  ok(await w.call(second(S), "POST", "/v1/money-approvals/wo1/decision", { approve: true }));
  const inv = ok(await w.call(ask(S), "GET", "/v1/invoices/w1"));
  assert.deepEqual([inv.balanceMinor, inv.paidMinor, inv.state], [0, 10000, "WRITTEN_OFF"]);
  assert.equal(ok(await w.call(ask(S), "GET", `/v1/patients/${S.patient}/summary`)).balanceDueMinor, 0);
  const posted = await w.db.system(async (c) => (await c.query("select debit_account, credit_account, amount_minor from ledger_entries where org_id=$1 and kind='WRITE_OFF'", [S.orgId])).rows);
  assert.deepEqual(posted.map((p) => [p.debit_account, p.credit_account, Number(p.amount_minor)]), [["BAD_DEBT", "RECEIVABLE", 30000]]);
  ok(await configure(S, { accrualCutOverDate: "2027-01-01", revenueDeliveryRule: "INVOICE_ISSUED" }));
  const v = await view(S);
  assert.equal(net(v, "BAD_DEBT"), 30000); assert.equal(net(v, "RECEIVABLE"), 0); assert.equal(net(v, "REVENUE"), -40000);
});
