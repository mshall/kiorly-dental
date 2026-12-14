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