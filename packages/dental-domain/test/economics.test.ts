import test from "node:test";
import assert from "node:assert/strict";
import { procedureEconomics, groupEconomics, revenueLine, type CostedProcedure } from "../src/economics.ts";

const policy = { chairCostPerMinuteMinor: 100 };
const base = (o: Partial<CostedProcedure> = {}): CostedProcedure => ({
  itemId: "i1", code: "D2740", practitionerId: "dr1", chairId: "c1", completed: true,
  quotedMinor: [{ quotationId: "q1", netMinor: 500000, status: "ACCEPTED" }],
  materialsMinor: 40000, labMinor: 150000, chairMinutes: 60, compensationMinor: 100000, ...o,
});

test("contribution is revenue minus materials, lab, chair time and compensation", () => {
  const e = procedureEconomics(base(), policy);
  assert.equal(e.revenueMinor, 500000);
  assert.equal(e.contributionMinor, 500000 - 40000 - 150000 - 6000 - 100000);
  assert.deepEqual(e.missing, []);
});

test("revenue counts once across quotation versions: only the newest ACCEPTED line supports it", () => {
  assert.equal(revenueLine([
    { quotationId: "q1", netMinor: 500000, status: "SUPERSEDED" },
    { quotationId: "q2", netMinor: 450000, status: "ACCEPTED" },
  ]), 450000);
  assert.equal(revenueLine([{ quotationId: "q1", netMinor: 500000, status: "ISSUED" }]), 0);
  assert.equal(revenueLine([{ quotationId: "q1", netMinor: 500000, status: "DECLINED" }]), 0);
});

test("an unknown cost gives no contribution and names what is missing; it is never zero", () => {
  const e = procedureEconomics(base({ materialsMinor: null, labMinor: null }), policy);
  assert.equal(e.contributionMinor, null);
  assert.deepEqual(e.missing, ["materials", "lab"]);
  const noChair = procedureEconomics(base(), { chairCostPerMinuteMinor: null });
  assert.equal(noChair.contributionMinor, null);
  assert.deepEqual(noChair.missing, ["chairTime"]);
});

test("a procedure that needs no lab has lab 0, not unknown", () => {
  assert.equal(procedureEconomics(base({ labMinor: 0 }), policy).contributionMinor, 500000 - 40000 - 6000 - 100000);
});

test("planned or in-progress work earns nothing yet and is not counted", () => {
  const e = procedureEconomics(base({ completed: false }), policy);
  assert.equal(e.counted, false); assert.equal(e.revenueMinor, 0);
});

test("groups report contribution over the complete procedures and count the incomplete ones; all incomplete is null", () => {
  const rows = [base({ itemId: "a" }), base({ itemId: "b", materialsMinor: null }), base({ itemId: "c", completed: false })].map((p) => ({ p, e: procedureEconomics(p, policy) }));
  const g = groupEconomics(rows, "practitionerId")[0]!;
  assert.equal(g.procedures, 2); assert.equal(g.incomplete, 1);
  assert.equal(g.revenueMinor, 1000000);
  assert.equal(g.contributionMinor, 500000 - 40000 - 150000 - 6000 - 100000);
  const h = groupEconomics([{ p: base({ materialsMinor: null }), e: procedureEconomics(base({ materialsMinor: null }), policy) }], "chairId")[0]!;
  assert.equal(h.contributionMinor, null);
});
