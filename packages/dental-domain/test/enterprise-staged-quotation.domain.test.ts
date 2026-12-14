import test from "node:test";
import assert from "node:assert/strict";
import {
  acceptPlan,
  buildQuotation,
  draftPlan,
  estimatePlan,
  itemPaymentEvent,
  lockedLines,
  planEvent,
  workOrderEvent,
  workOrderOverview,
  draftWorkOrder,
  recordDisinfection,
} from "../src/index.ts";

const T = "2026-12-13T10:00:00.000Z";
let n = 0;
const o = (extra: object = {}) => ({ key: `ent-${n++}`, actor: "dr-1", at: T, ...extra });

test("enterprise dental depth: three phases, partial pay, late lab, revised plan keeps accepted digest", () => {
  const prices = { currency: "EGP", pricesMinor: { "KD-EXAM": 20000, "KD-FILL-COMP": 80000, "KD-CROWN": 250000 } };
  let plan = draftPlan({
    id: "pl-ent",
    patientRef: "pt-syn",
    items: [
      { id: "exam", procedureCode: "KD-EXAM", phase: 1 },
      { id: "fill16", procedureCode: "KD-FILL-COMP", phase: 1, tooth: 16, surfaces: ["O"] },
      { id: "crown26", procedureCode: "KD-CROWN", phase: 2, tooth: 26, dependsOn: ["fill16"] },
    ],
  });
  plan = acceptPlan(planEvent(plan, "present", o()), { by: "PATIENT", consentRef: "c1", patientIsMinor: false }, o());
  const digest = plan.acceptedDigest;
  const q1 = buildQuotation(plan, prices);
  plan = itemPaymentEvent(plan, "exam", "invoice", o());
  plan = itemPaymentEvent(plan, "exam", "pay_part", o());
  const locked = lockedLines(plan, q1.lines);
  const q2 = buildQuotation(plan, prices, {}, locked);
  assert.equal(q2.lines.find((l) => l.itemId === "exam")!.totalMinor, 20000);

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
  assert.equal(workOrderOverview(lab, "2026-12-13T12:00:00.000Z").overdue, true);

  const revised = draftPlan({
    id: "pl-ent-r2",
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
  assert.equal(plan.acceptedDigest, digest);
  assert.ok(estimatePlan(revised, prices).totalMinor > q1.totalMinor);
});
