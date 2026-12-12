import test from "node:test";
import assert from "node:assert/strict";
import { buildPresentation, type ApprovedExplanation } from "../src/presentation.ts";
import type { QuotationContent } from "../src/quotation.ts";

const q: QuotationContent = {
  currency: "EGP", planDigest: "p", digest: "d1", totalMinor: 700000,
  lines: [
    { itemId: "i1", code: "D2740", phase: 2, tooth: 14, unitMinor: 500000, discountMinor: 50000, totalMinor: 450000 },
    { itemId: "i2", code: "D1110", phase: 1, unitMinor: 250000, discountMinor: 0, totalMinor: 250000 },
  ],
};
const ex: Record<string, ApprovedExplanation> = {
  D2740: { text: "Crown on tooth 14", alternatives: [{ text: "Large filling" }], visits: 2 },
  D1110: { text: "Cleaning", alternatives: [] },
};

test("phases are ordered, subtotals add up to the quotation total and the digest is bound", () => {
  const p = buildPresentation(q, ex, "dr1");
  assert.deepEqual(p.phases.map((x) => x.phase), [1, 2]);
  assert.deepEqual(p.phases.map((x) => x.subtotalMinor), [250000, 450000]);
  assert.equal(p.totalMinor, 700000); assert.equal(p.quotationDigest, "d1");
});

test("an item without a clinician-approved explanation blocks the presentation", () => {
  assert.throws(() => buildPresentation(q, { D1110: ex.D1110! }, "dr1"), (e: any) => e.code === "PRESENT_EXPLANATION_MISSING");
});

test("alternatives and visits appear only when the clinician supplied them", () => {
  const p = buildPresentation(q, ex, "dr1");
  assert.equal(p.phases[0]!.items[0]!.visits, undefined);
  assert.deepEqual(p.phases[0]!.items[0]!.alternatives, []);
  assert.equal(p.phases[1]!.items[0]!.visits, 2);
});

test("every presentation carries the notices that acceptance is not consent and charges nothing", () => {
  const p = buildPresentation(q, ex, "dr1");
  assert.ok(p.notices.includes("ACCEPTANCE_IS_NOT_CONSENT") && p.notices.includes("NOTHING_CHARGED_BY_ACCEPTING"));
});

test("a clinician must issue it, and a total that differs from the quotation is refused", () => {
  assert.throws(() => buildPresentation(q, ex, " "), (e: any) => e.code === "PRESENT_CLINICIAN_REQUIRED");
  assert.throws(() => buildPresentation({ ...q, totalMinor: 1 }, ex, "dr1"), (e: any) => e.code === "PRESENT_TOTAL_MISMATCH");
});
