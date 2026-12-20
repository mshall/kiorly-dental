// GA pass (founder decision 4 Dec 2026, "Keep the gate"): Kiorly Dental is available to every entitled practice, and each practice opens for
// clinical work only after gate GDN1 (a credentialed dentist's clinical safety review) is recorded for it by a Kiorly admin. The practice sees a
// clear PENDING_CLINICAL_SAFETY_REVIEW state, never a "beta" label, and the evidence lives in one place (flag_state of dental.enabled). The admin can prepare
// settings (chairs, fees, forms, sterilization policy) while pending; patient and clinical writes wait for the review.
import test, { after, before } from "node:test";
import assert from "node:assert/strict";
import { ALL_ENTITLEMENTS, createWorld, ok, who } from "./helpers.ts";
import type { World } from "./helpers.ts";

let w: World;
before(async () => { w = await createWorld(); });
after(async () => { await w.close(); });

async function practice(label: string, entitlements = ALL_ENTITLEMENTS) {
  const orgId = `${label}_${Math.random().toString(36).slice(2, 10)}`; const K = who.kiorly(orgId);
  ok(await w.call(K, "POST", "/v1/admin/organizations", { id: orgId, name: orgId, structure: "INDEPENDENT_ORGANIZATION", kiorly: "DISCONNECTED", hostVerticals: [] }));
  ok(await w.call(K, "PUT", `/v1/admin/organizations/${orgId}/entitlements`, { keys: entitlements }));
  // dental.enabled is GA default-ON (manifest, programme flag register). A practice is HELD at the GDN1 gate by an explicit Kiorly-admin override of the master flag.
  ok(await w.call(K, "PUT", `/v1/admin/organizations/${orgId}/flags`, { flags: { "dental.enabled": false }, gateEvidence: {} }));
  return orgId;
}
const fd = (org: string) => ({ userId: "fd-1", orgId: org, role: "STAFF" as const, permissions: ["dental.view", "dental.front_desk", "dental.plan"] });

test("a new entitled practice is PENDING_CLINICAL_SAFETY_REVIEW: settings can be prepared, every patient and clinical write waits for GDN1", async () => {
  const org = await practice("act");
  const boot = ok(await w.call(who.admin(org), "GET", "/v1/mobile/bootstrap"));
  assert.deepEqual([boot.activation.state, boot.activation.gate], ["PENDING_CLINICAL_SAFETY_REVIEW", "GDN1"]);
  assert.equal(boot.activation.evidence, undefined, "staff see the state, not the evidence reference");
  ok(await w.call(who.admin(org), "PUT", "/v1/config/dental/ORGANIZATION", { value: { chairTurnoverMinutes: 15 }, reason: "set-up while the review is pending" }));
  const reg = await w.call(fd(org), "POST", "/v1/patients", { patientRef: "p-1", dob: "1990-01-01", profile: { fullName: "Synthetic Person", locale: "en", allergies: [], conditions: [], medications: [] } });
  assert.deepEqual([reg.status, reg.body.code, reg.body.key], [403, "FEATURE_DISABLED", "dental.enabled"], "nothing patient-facing runs before the review (the gate is kept)");
  const st = ok(await w.call(who.admin(org), "GET", "/v1/onboarding"));
  assert.equal(st.activation.state, "PENDING_CLINICAL_SAFETY_REVIEW"); assert.equal(st.activation.evidence, null);
  const list = ok(await w.call(who.kiorly(org), "GET", "/v1/admin/organizations")).organizations.find((o: { id: string }) => o.id === org);
  assert.equal(list.activation, "PENDING_CLINICAL_SAFETY_REVIEW");
  assert.ok(boot.flags["dental.queue"], "the waiting-room queue is on by default (GA pass)");
});

test("only a Kiorly admin records GDN1 and launch-locked gates: a practice administrator cannot record either, even with an evidence text", async () => {
  const org = await practice("self");
  // dental.enabled is GA default-ON and no longer launch-locked, so the practice flag switch is not the gate recorder; launch-locked flags still are.
  const r = await w.call(who.admin(org), "PUT", `/v1/admin/organizations/${org}/flags`, { flags: { "dental.erx_handoff": true }, gateEvidence: { "dental.erx_handoff": "self-declared" } });
  assert.deepEqual([r.status, r.body.code], [403, "GATE_RECORDER_REQUIRED"]);
  const a = await w.call(who.admin(org), "POST", `/v1/admin/organizations/${org}/activation`, { gateEvidence: "self-declared" });
  assert.equal(a.status, 403);
  assert.equal(ok(await w.call(who.admin(org), "GET", "/v1/mobile/bootstrap")).activation.state, "PENDING_CLINICAL_SAFETY_REVIEW", "no GDN1 evidence is recorded by a practice administrator");
  ok(await w.call(who.admin(org), "PUT", `/v1/admin/organizations/${org}/flags`, { flags: { "dental.lab_work_orders": false } }), 200);
});

test("Kiorly admin activation records the GDN1 evidence once (reference, who, when) and the practice becomes ACTIVE", async () => {
  const org = await practice("go"); const K = who.kiorly(org);
  const empty = await w.call(K, "POST", `/v1/admin/organizations/${org}/activation`, { gateEvidence: "  " });
  assert.deepEqual([empty.status, empty.body.code], [400, "GATE_EVIDENCE_REQUIRED"]);
  const on = ok(await w.call(K, "POST", `/v1/admin/organizations/${org}/activation`, { gateEvidence: "GDN1-2026-12-04-review-ref" }));
  assert.equal(on.activation.state, "ACTIVE"); assert.equal(on.activation.evidence.reference, "GDN1-2026-12-04-review-ref");
  assert.equal(on.activation.evidence.recordedBy, "kiorly-admin"); assert.match(on.activation.evidence.recordedAt, /^\d{4}-\d{2}-\d{2}T/);
  assert.equal(ok(await w.call(who.admin(org), "GET", "/v1/onboarding")).activation.evidence.reference, "GDN1-2026-12-04-review-ref");
  assert.equal(ok(await w.call(who.admin(org), "GET", "/v1/mobile/bootstrap")).activation.state, "ACTIVE");
  ok(await w.call(fd(org), "POST", "/v1/patients", { patientRef: "p-1", dob: "1990-01-01", profile: { fullName: "Synthetic Person", locale: "en", allergies: [], conditions: [], medications: [] } }));
  ok(await w.call(who.dentist(org), "POST", "/v1/exams", { examId: "ex-1", patientRef: "p-1", dentition: "PERMANENT" }));
});

test("a practice without the dental.access entitlement is NOT_ENTITLED, not pending review", async () => {
  const org = await practice("noent", ["dental.specialties"]);
  const st = ok(await w.call(who.kiorly(org), "GET", `/v1/admin/organizations/${org}/onboarding`));
  assert.equal(st.activation.state, "NOT_ENTITLED");
});
