// E22 clinical safety on the shared engine (@kiorex/engines safetyRules): versioned rule sets with clinical approval, checked before prescriptions and
// procedures. Safety invariants: no approved rule ships, so by default nothing is blocked or alerted; a draft never fires; only a verified clinician other
// than the author approves; an approved BLOCK rule stops the prescription for the patient it matches; the newest approved version wins.
import test, { after, before } from "node:test";
import assert from "node:assert/strict";
import { buildSite, createWorld, ok, who } from "./helpers.ts";
import type { Site, World } from "./helpers.ts";

let w: World; let S: Site;
const lead = (o: string, id = "lead-1") => ({ ...who.dentist(o), userId: id, permissions: [...who.dentist(o).permissions, "dental.prescribe", "dental.admin", "dental.front_desk"] });
const amox = { drug: "Amoxicillin", strength: "500 mg", dose: "1 capsule", route: "ORAL", frequency: "every 8 hours", durationDays: 5 };
before(async () => {
  w = await createWorld(); S = await buildSite(w, { label: "saf" });
  ok(await w.call(lead(S.orgId), "POST", "/v1/patients", { patientRef: "pen", dob: "1980-01-01", profile: { fullName: "Synthetic Allergic", locale: "en", messagingOptIn: false, allergies: ["Penicillin"], conditions: [], medications: ["Warfarin"], anticoagulant: true } }));
});
after(async () => { await w.close(); });

test("default: no rule set ships, so a prescription for an allergic patient is not blocked and the check reports no alerts", async () => {
  const c = ok(await w.call(lead(S.orgId), "POST", "/v1/safety/check", { patientRef: "pen", drugs: ["Amoxicillin"] }));
  assert.deepEqual(c.alerts, []); assert.equal(c.ruleSet.approvedRules, 0);
  ok(await w.call(lead(S.orgId), "POST", "/v1/prescriptions", { prescriptionId: "rx-0", patientRef: "pen", items: [amox], indication: "abscess" }));
});

test("rule lifecycle: a draft never fires; the author cannot approve; a non-clinical or unverified approver is refused; a verified clinician approves", async () => {
  ok(await w.call(lead(S.orgId), "POST", "/v1/safety/rules", { ruleId: "pen-amox", kind: "INTERACTION", a: "allergy:penicillin", b: "drug:amoxicillin", severity: "BLOCK" }));
  assert.deepEqual(ok(await w.call(lead(S.orgId), "POST", "/v1/safety/check", { patientRef: "pen", drugs: ["Amoxicillin"] })).alerts, [], "a draft never fires");
  assert.equal((await w.call(lead(S.orgId), "POST", "/v1/safety/rules/pen-amox/1/approve", {})).body.code, "MAKER_CANNOT_CHECK");
  assert.equal((await w.call({ ...who.admin(S.orgId), userId: "office-1" }, "POST", "/v1/safety/rules/pen-amox/1/approve", {})).status, 403, "needs the clinical signing role");
  assert.equal((await w.call({ ...lead(S.orgId, "dr-2"), credentialStatus: "UNVERIFIED" }, "POST", "/v1/safety/rules/pen-amox/1/approve", {})).body.code, "CLINICAL_APPROVER_REQUIRED");
  const a = ok(await w.call(lead(S.orgId, "dr-2"), "POST", "/v1/safety/rules/pen-amox/1/approve", {})); assert.equal(a.state, "APPROVED"); assert.equal(a.approver, "dr-2");
});

test("approved rules: BLOCK stops the prescription for the matching patient only; WARN alerts before a procedure; newest approved version wins", async () => {
  const L = lead(S.orgId);
  const blocked = await w.call(L, "POST", "/v1/prescriptions", { prescriptionId: "rx-1", patientRef: "pen", items: [amox], indication: "abscess" });
  assert.equal(blocked.body.code, "SAFETY_BLOCK"); assert.deepEqual(blocked.body.rules, ["pen-amox@1"]);
  ok(await w.call(L, "POST", "/v1/prescriptions", { prescriptionId: "rx-2", patientRef: S.patient, items: [amox], indication: "abscess" }));
  ok(await w.call(L, "POST", "/v1/safety/rules", { ruleId: "anticoag-extraction", kind: "INTERACTION", a: "anticoagulant", b: "procedure:KD-EXTRACT", severity: "WARN" }));
  ok(await w.call(lead(S.orgId, "dr-2"), "POST", "/v1/safety/rules/anticoag-extraction/1/approve", {}));
  const c = ok(await w.call(L, "POST", "/v1/safety/check", { patientRef: "pen", procedures: ["KD-EXTRACT"] })); assert.deepEqual(c.alerts.map((x: any) => [x.ruleId, x.severity]), [["anticoag-extraction", "WARN"]]);
  ok(await w.call(L, "POST", "/v1/safety/rules", { ruleId: "pen-amox", kind: "INTERACTION", a: "allergy:penicillin", b: "drug:amoxicillin", severity: "WARN" }));
  ok(await w.call(lead(S.orgId, "dr-2"), "POST", "/v1/safety/rules/pen-amox/2/approve", {}));
  const now = ok(await w.call(L, "POST", "/v1/safety/check", { patientRef: "pen", drugs: ["Amoxicillin"] })); assert.deepEqual(now.alerts.map((x: any) => [x.ruleId, x.version, x.severity]), [["pen-amox", 2, "WARN"]], "version 1 retired");
  ok(await w.call(L, "POST", "/v1/prescriptions", { prescriptionId: "rx-3", patientRef: "pen", items: [amox], indication: "abscess" }));
});
