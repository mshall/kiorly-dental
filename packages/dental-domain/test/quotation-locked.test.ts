import test from "node:test";
import assert from "node:assert/strict";
import { buildQuotation, draftPlan, itemPaymentEvent, lockedLines, patientPlanView } from "../src/index.ts";

const plan0 = () => draftPlan({ id: "pl", patientRef: "p1", items: [{ id: "a", procedureCode: "KD-EXAM", phase: 1 }, { id: "b", procedureCode: "KD-FILL-COMP", phase: 2, tooth: 16, surfaces: ["O"] }] });
const old = { currency: "EGP", pricesMinor: { "KD-EXAM": 30000, "KD-FILL-COMP": 80000 } };
const now = { currency: "EGP", pricesMinor: { "KD-EXAM": 35000, "KD-FILL-COMP": 90000 } };
const o = { key: "k", actor: "u", at: "2027-02-10T08:00:00.000Z" };

test("K1: a billed item keeps its quoted amount in a later quotation; open items follow the current prices", () => {
  const q1 = buildQuotation(plan0(), old);
  const billed = itemPaymentEvent(itemPaymentEvent(plan0(), "a", "invoice", o), "a", "pay_part", { ...o, key: "k2" });
  const locked = lockedLines(billed, q1.lines);
  assert.deepEqual(Object.keys(locked), ["a"]);
  const q2 = buildQuotation(billed, now, {}, locked);
  assert.equal(q2.lines.find((l) => l.itemId === "a")!.totalMinor, 30000); assert.equal(q2.lines.find((l) => l.itemId === "b")!.totalMinor, 90000); assert.equal(q2.totalMinor, 120000);
  assert.equal(buildQuotation(plan0(), now, {}, lockedLines(plan0(), q1.lines)).totalMinor, 125000, "nothing billed: everything is recalculated");
  assert.throws(() => buildQuotation(billed, now, { a: 5000 }, locked), /already billed/);
  assert.equal(lockedLines(billed, undefined)["a"], undefined, "no earlier quotation: nothing to lock");
});
test("K1: the patient view shows the locked amount for a billed item", () => {
  const v = patientPlanView(plan0() as never, now, { a: 30000 });
  assert.equal(v.phases[0]!.items[0]!.priceMinor, 30000); assert.equal(v.totalMinor, 120000);
});
