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

// Both V6 flags are GA default-ON (conformance allowlist). "Off" is an explicit org override, not the default.
const setFlag = async (world: World, orgId: string, key: string, on: boolean) =>
  ok(await world.call(who.kiorly(orgId), "PUT", `/v1/admin/organizations/${orgId}/flags`, { flags: { [key]: on }, gateEvidence: on ? { [key]: "TEST-GATE" } : {} }));

test("procedure economics is default ON; an explicit org override to off answers 404; re-enabling restores it", async () => {
  const adm = who.admin(S.orgId);
  assert.ok(Array.isArray(ok(await w.call(adm, "GET", "/v1/fi/procedure-economics")).procedures));
  await setFlag(w, S.orgId, PROCEDURE_ECONOMICS_FLAG, false);
  assert.equal((await w.call(adm, "GET", "/v1/fi/procedure-economics")).status, 404);
  await setFlag(w, S.orgId, PROCEDURE_ECONOMICS_FLAG, true);
  const on = ok(await w.call(adm, "GET", "/v1/fi/procedure-economics"));
  assert.ok(Array.isArray(on.procedures));
});

test("plan presentation is FEATURE_DISABLED when dental.treatment_presentation is explicitly off", async () => {
  const adm = who.admin(S.orgId);
  await setFlag(w, S.orgId, PRESENTATION_FLAG, false);
  assert.equal((await w.call(adm, "POST", "/v1/plans/p1/presentation", { quotationId: "q1", explanations: { "KD-EXAM": { text: "Examination" } }, issuedBy: "dr-1" })).status, 403);
  await setFlag(w, S.orgId, PRESENTATION_FLAG, true);
});

test("procedure economics config and chair utilisation answer 404 when dental.procedure_economics is explicitly off", async () => {
  const w2 = await createWorld();
  try { // always close the world: a leaked pool on assertion failure hangs the whole suite until the CI timeout
    const s2 = await buildSite(w2, { label: "v6cfg", flags: [...ALL_FLAGS, "dental.financial_intelligence"] });
    const adm = who.admin(s2.orgId);
    await setFlag(w2, s2.orgId, PROCEDURE_ECONOMICS_FLAG, false);
    assert.equal((await w2.call(adm, "GET", "/v1/fi/procedure-economics/config")).status, 404);
    assert.equal((await w2.call(adm, "GET", `/v1/chairs/${s2.chair}/utilisation?start=2027-02-11T09:00:00.000Z&end=2027-02-11T17:00:00.000Z`)).status, 404);
  } finally { await w2.close(); }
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