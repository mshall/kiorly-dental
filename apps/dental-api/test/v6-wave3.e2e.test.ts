// V6 Wave 3: procedure economics (FI) and treatment presentation routes.
import test, { after, before } from "node:test";
import assert from "node:assert/strict";
import { PROCEDURE_ECONOMICS_FLAG } from "../src/fi.ts";
import { PRESENTATION_FLAG } from "../src/quotations.ts";
import { ALL_FLAGS, buildSite, createWorld, ok, who } from "./helpers.ts";
import type { Site, World } from "./helpers.ts";

let w: World; let S: Site;

before(async () => {
  w = await createWorld();
  S = await buildSite(w, { label: "v6w3", flags: [...ALL_FLAGS, "dental.financial_intelligence"] });
});
after(async () => { await w.close(); });

test("procedure economics returns 404 until dental.procedure_economics is enabled", async () => {
  const adm = who.admin(S.orgId);
  assert.equal((await w.call(adm, "GET", "/v1/fi/procedure-economics")).status, 404);
  ok(await w.call(who.kiorly(S.orgId), "PUT", `/v1/admin/organizations/${S.orgId}/flags`, {
    flags: { [PROCEDURE_ECONOMICS_FLAG]: true },
    gateEvidence: { [PROCEDURE_ECONOMICS_FLAG]: "TEST-GATE" },
  }));
  const on = ok(await w.call(adm, "GET", "/v1/fi/procedure-economics"));
  assert.ok(Array.isArray(on.procedures));
});

test("plan presentation is FEATURE_DISABLED until dental.treatment_presentation is on", async () => {
  const adm = who.admin(S.orgId);
  assert.equal((await w.call(adm, "POST", "/v1/plans/p1/presentation", { quotationId: "q1", explanations: { "KD-EXAM": { text: "Examination" } }, issuedBy: "dr-1" })).status, 403);
  ok(await w.call(who.kiorly(S.orgId), "PUT", `/v1/admin/organizations/${S.orgId}/flags`, {
    flags: { [PRESENTATION_FLAG]: true },
    gateEvidence: { [PRESENTATION_FLAG]: "TEST-GATE" },
  }));
});

test("procedure economics config and chair utilisation answer 404 until dental.procedure_economics is on", async () => {
  const w2 = await createWorld();
  const s2 = await buildSite(w2, { label: "v6cfg", flags: [...ALL_FLAGS, "dental.financial_intelligence"] });
  const adm = who.admin(s2.orgId);
  assert.equal((await w2.call(adm, "GET", "/v1/fi/procedure-economics/config")).status, 404);
  assert.equal((await w2.call(adm, "GET", `/v1/chairs/${s2.chair}/utilisation?start=2027-02-11T09:00:00.000Z&end=2027-02-11T17:00:00.000Z`)).status, 404);
  await w2.close();
});

test("procedure economics config persists chair cost and compensation rules; chair utilisation uses domain gaps", async () => {
  const adm = who.admin(S.orgId);
  const cfg = ok(await w.call(adm, "GET", "/v1/fi/procedure-economics/config"));
  assert.equal(cfg.version, 0);
  ok(await w.call(adm, "PUT", "/v1/fi/procedure-economics/config", {
    reason: "e2e",
    chairCostPerMinuteMinor: 50,
    minGapMinutes: 30,
    compensationRules: [{ kind: "FIXED_MINOR", code: "KD-EXAM", amountMinor: 5000 }],
  }));
  ok(await w.call(adm, "POST", "/v1/appointments", {
    appointmentId: "util-a1", patientRef: S.patient, chairId: S.chair, dentistId: "dr-1", reason: "check",
    start: "2027-02-11T09:00:00.000Z", end: "2027-02-11T10:00:00.000Z",
  }));
  const util = ok(await w.call(adm, "GET", `/v1/chairs/${S.chair}/utilisation?start=2027-02-11T09:00:00.000Z&end=2027-02-11T17:00:00.000Z`));
  assert.equal(util.chairId, S.chair);
  assert.ok(util.bookedMinutes >= 60);
  assert.ok(Array.isArray(util.gaps));
});