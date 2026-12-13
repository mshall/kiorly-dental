import test from "node:test";
import assert from "node:assert/strict";
import {
  acceptPlan,
  balance,
  completeSession,
  draftInvoice,
  draftPlan,
  draftWorkOrder,
  estimatePlan,
  invoiceState,
  issueInvoice,
  itemPaymentEvent,
  linesFromPlan,
  planEvent,
  planStatus,
  recordDisinfection,
  recordReceipt,
  workOrderEvent,
  workOrderOverview,
} from "../src/index.ts";

const T = "2026-12-13T10:00:00.000Z";
let n = 0;
const o = (extra: object = {}) => ({ key: `v5-${n++}`, actor: "dr-1", at: T, ...extra });

test("V5 P1 dental staged plan: partial payment, delayed lab work, remaining stages, approved history", () => {
  const prices = { currency: "EGP", pricesMinor: { "KD-EXAM": 20000, "KD-FILL-COMP": 80000, "KD-CROWN": 250000 } };
  let plan = draftPlan({
    id: "pl-v5",
    patientRef: "pt-syn",
    items: [
      { id: "exam", procedureCode: "KD-EXAM", phase: 1 },
      { id: "fill16", procedureCode: "KD-FILL-COMP", phase: 1, tooth: 16, surfaces: ["O"] },
      { id: "crown26", procedureCode: "KD-CROWN", phase: 2, tooth: 26, dependsOn: ["fill16"] },
    ],
  });
  const presented = estimatePlan(plan, prices);
  assert.equal(presented.complete, true);
  assert.equal(presented.totalMinor, 350000);
  plan = acceptPlan(planEvent(plan, "present", o()), { by: "PATIENT", consentRef: "c-syn", patientIsMinor: false }, o());
  const acceptedDigest = plan.acceptedDigest;
  assert.ok(acceptedDigest);

  plan = completeSession(plan, "exam", { availableImaging: [] }, o());
  plan = itemPaymentEvent(plan, "exam", "invoice", o());
  plan = itemPaymentEvent(plan, "exam", "pay_part", o());

  let inv = issueInvoice(
    draftInvoice({
      id: "inv-1",
      number: "D-1",
      patientRef: "pt-syn",
      currency: "EGP",
      planId: plan.id,
      lines: linesFromPlan(plan, ["exam", "fill16"], prices.pricesMinor),
      at: T,
      by: "rec-1",
    }),
    T,
  );
  inv = recordReceipt(inv, { id: "r1", kind: "PAYMENT", amountMinor: 50000, method: "CASH", at: T, by: "rec-1", key: "pay-1" });
  assert.equal(invoiceState(inv), "PARTIALLY_PAID");
  assert.equal(balance(inv), 50000);

  let lab = draftWorkOrder({
    id: "wo-crown",
    patientRef: "pt-syn",
    planId: plan.id,
    planItemIds: ["crown26"],
    vendor: { kind: "EXTERNAL", vendorId: "lab-syn" },
    impression: { kind: "PHYSICAL" },
    dueAt: "2026-12-10T00:00:00.000Z",
    items: [{ type: "CROWN", teeth: [26], material: "ZIRCONIA", shade: "A2" }],
  });
  lab = recordDisinfection(lab, { by: "asst-1", at: T, agent: "glutaraldehyde" });
  for (const e of ["send", "vendor_accept", "start_production"] as const) lab = workOrderEvent(lab, e, o());
  const overdue = workOrderOverview(lab, "2026-12-13T12:00:00.000Z");
  assert.equal(overdue.overdue, true);

  const revised = draftPlan({
    id: "pl-v5-r2",
    patientRef: "pt-syn",
    supersedes: plan,
    items: [
      { id: "exam", procedureCode: "KD-EXAM", phase: 1 },
      { id: "fill16", procedureCode: "KD-FILL-COMP", phase: 1, tooth: 16, surfaces: ["O"] },
      { id: "crown26", procedureCode: "KD-CROWN", phase: 2, tooth: 26, dependsOn: ["fill16"] },
      { id: "fill17", procedureCode: "KD-FILL-COMP", phase: 2, tooth: 17, surfaces: ["O"] },
    ],
  });
  assert.equal(revised.version, 2);
  assert.equal(revised.supersedesPlanId, "pl-v5");
  assert.equal(plan.acceptedDigest, acceptedDigest, "approved v1 digest is unchanged");
  const remaining = estimatePlan(revised, prices);
  assert.equal(remaining.totalMinor, 430000);
  const st = planStatus(plan);
  assert.equal(st.payment.PARTIALLY_PAID, 1);
  assert.ok(st.progress.percent < 100);
  assert.equal(balance(inv), 50000, "invoice for accepted stages is not recalculated by a later draft");
});
