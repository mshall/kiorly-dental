// E32 reconciliation on the shared engine (@kiorex/engines reconcile): Kiorly Pay payouts (which captured online payments they settle, gross, fees, net)
// matched against the practice's bank lines. Money invariants: a payout's gross equals what Dental captured for its payments (net of refunds), no payment
// is in two payouts, whole minor units only, each bank line matched at most once; differences stay visible as exceptions, nothing is adjusted silently.
import test, { after, before } from "node:test";
import assert from "node:assert/strict";
import { buildSite, createWorld, ok, who } from "./helpers.ts";
import type { Site, World } from "./helpers.ts";

let w: World; let S: Site;
const bill = (o: string) => ({ ...who.viewer(o), userId: "bill-1", permissions: ["dental.view", "dental.billing.view", "dental.billing.manage"] });
before(async () => {
  w = await createWorld(); S = await buildSite(w, { label: "rec" });
  await w.db.system(async (c) => { for (const [id, cap, ref] of [["pi_a", 30000, 0], ["pi_b", 50000, 5000], ["pi_c", 20000, 0], ["pi_open", 0, 0]] as const)
    await c.query("insert into online_payments(org_id,intent_id,subject_type,subject_id,purpose,model,merchant_id,amount_minor,currency,status,captured_minor,refunded_minor,created_by) values($1,$2,'dental_invoice','inv-x','FULL','STANDALONE','m_a',$3,'EGP',$4,$5,$6,'test')", [S.orgId, id, Math.max(cap, 1000), cap ? "SUCCEEDED" : "REQUIRES_METHOD", cap, ref]); });
});
after(async () => { await w.close(); });

test("payout import: gross must equal Dental's captured minus refunded for its payments; unknown, uncaptured or already-paid-out payments are refused; whole minor units", async () => {
  const b = bill(S.orgId);
  assert.equal((await w.call(b, "POST", "/v1/payouts", { payoutId: "po_1", paidOn: "2027-02-12", currency: "EGP", grossMinor: 80000, feesMinor: 1200.5, intentIds: ["pi_a", "pi_b"] })).status, 400);
  assert.equal((await w.call(b, "POST", "/v1/payouts", { payoutId: "po_1", paidOn: "2027-02-12", currency: "EGP", grossMinor: 80001, feesMinor: 1200, intentIds: ["pi_a", "pi_b"] })).body.code, "PAYOUT_GROSS_MISMATCH");
  assert.equal((await w.call(b, "POST", "/v1/payouts", { payoutId: "po_1", paidOn: "2027-02-12", currency: "EGP", grossMinor: 1000, feesMinor: 0, intentIds: ["pi_open"] })).body.code, "PAYMENT_NOT_CAPTURED");
  assert.equal((await w.call(b, "POST", "/v1/payouts", { payoutId: "po_1", paidOn: "2027-02-12", currency: "EGP", grossMinor: 1, feesMinor: 0, intentIds: ["pi_zz"] })).body.code, "NOT_FOUND");
  const p = ok(await w.call(b, "POST", "/v1/payouts", { payoutId: "po_1", paidOn: "2027-02-12", currency: "EGP", grossMinor: 75000, feesMinor: 1200, intentIds: ["pi_a", "pi_b"] }));
  assert.equal(p.netMinor, 73800);
  assert.equal((await w.call(b, "POST", "/v1/payouts", { payoutId: "po_2", paidOn: "2027-02-13", currency: "EGP", grossMinor: 30000, feesMinor: 0, intentIds: ["pi_a"] })).body.code, "ALREADY_PAID_OUT");
  ok(await w.call(b, "POST", "/v1/payouts", { payoutId: "po_3", paidOn: "2027-02-14", currency: "EGP", grossMinor: 20000, feesMinor: 400, intentIds: ["pi_c"] }));
});

test("reconcile payouts with bank lines: matches by reference or amount and date, each line at most once, the rest listed as exceptions", async () => {
  const b = bill(S.orgId);
  assert.equal((await w.call(b, "POST", "/v1/bank-lines", { lines: [{ lineId: "bl-1", date: "2027-02-13", amountMinor: 738.0, reference: "x" }] })).status, 200, "738.0 is a whole number");
  ok(await w.call(b, "POST", "/v1/bank-lines", { lines: [{ lineId: "bl-2", date: "2027-02-13", amountMinor: 73800, reference: "KIORLY PAY po_1" }, { lineId: "bl-3", date: "2027-02-15", amountMinor: 19600, reference: "transfer" }, { lineId: "bl-4", date: "2027-02-15", amountMinor: 19600, reference: "transfer dup" }] }));
  assert.equal((await w.call(b, "POST", "/v1/bank-lines", { lines: [{ lineId: "bl-9", date: "2027-02-15", amountMinor: 10.5, reference: "x" }] })).status, 400);
  const r = ok(await w.call(b, "POST", "/v1/reconciliations", {}));
  assert.deepEqual(r.matches.map((m: any) => [m.payoutId, m.lineId, m.kind]), [["po_1", "bl-2", "AMOUNT_DATE"]]);
  assert.deepEqual(r.unmatchedPayouts, ["po_3"], "two bank lines fit po_3: ambiguous, left for a person"); assert.deepEqual(r.unmatchedLines.sort(), ["bl-1", "bl-3", "bl-4"]);
  assert.equal(new Set(r.matches.map((m: any) => m.lineId)).size, r.matches.length, "no bank line matched twice");
  assert.equal((await w.call({ ...who.viewer(S.orgId), permissions: ["dental.view"] }, "POST", "/v1/reconciliations", {})).status, 403);
  // a person settles the ambiguous one: same amount only, each line once, audited
  assert.equal((await w.call(b, "POST", "/v1/reconciliations/matches", { payoutId: "po_3", lineId: "bl-1" })).body.code, "AMOUNT_MISMATCH");
  ok(await w.call(b, "POST", "/v1/reconciliations/matches", { payoutId: "po_3", lineId: "bl-3", note: "checked the bank portal" }));
  assert.equal((await w.call(b, "POST", "/v1/reconciliations/matches", { payoutId: "po_3", lineId: "bl-4" })).body.code, "ALREADY_MATCHED", "a payout is matched once");
  const r2 = ok(await w.call(b, "POST", "/v1/reconciliations", {})); assert.deepEqual(r2.unmatchedPayouts, []); assert.deepEqual(r2.unmatchedLines.sort(), ["bl-1", "bl-4"]);
  assert.ok(r2.matches.some((m: any) => m.payoutId === "po_3" && m.lineId === "bl-3" && m.kind === "MANUAL"));
});
