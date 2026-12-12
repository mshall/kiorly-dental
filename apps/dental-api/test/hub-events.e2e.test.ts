// Wave 2 messages through the Kiorly MessagingHub (S02 waitlist offer, S08 review invitation, S07 recall queue) and the cross-product vertical events behind
// dental.vertical_events (launch-locked OFF). Every event is validated against @kiorly/contracts 1.60.0 (KX_CONTRACT_STRICT=1 in the tests). Synthetic data only.
import test, { after, before } from "node:test";
import assert from "node:assert/strict";
import { buildSite, createWorld, iso, ok, who } from "./helpers.ts";
import type { Site, World } from "./helpers.ts";

let w: World; let S: Site;
const fd = (org: string) => ({ ...who.viewer(org), userId: "fd-1", permissions: ["dental.view", "dental.front_desk"] });
const setFlag = (key: string, on: boolean) => w.db.system((c) => c.query("insert into flag_state(org_id,key,enabled,updated_by,gate_evidence) values($1,$2,$3,'test','G-test') on conflict (org_id,key) do update set enabled=$3", [S.orgId, key, on]));
const hub = async () => (await w.db.system((c) => c.query("select purpose, request from comms_outbox where org_id=$1 order by created_at", [S.orgId]))).rows;
const events = async (name: string) => (await w.db.system((c) => c.query("select status, event from outbox where org_id=$1 and event->>'name'=$2 order by id", [S.orgId, name]))).rows;
async function patient(ref: string, linked: boolean) {
  ok(await w.call(fd(S.orgId), "POST", "/v1/patients", { patientRef: ref, dob: "1990-01-01", profile: { fullName: "Synthetic Person", locale: "en", messagingOptIn: true, allergies: [], conditions: [], medications: [] } }));
  if (linked) await w.db.system((c) => c.query("insert into patient_links(org_id,kiorex_user_ref,patient_ref) values($1,$2,$3)", [S.orgId, `kxu-${ref}`, ref]));
}
before(async () => { w = await createWorld(); S = await buildSite(w, { label: "hubev", kiorex: "CONNECTED" }); await patient("hp1", true); await patient("hp2", false); });
after(async () => { await w.close(); });

test("hub OFF: offers and invitations are recorded and nothing is queued", async () => {
  ok(await w.call(fd(S.orgId), "POST", "/v1/waitlist", { entryId: "we0", patientRef: "hp1", serviceRef: "dental_cleaning" }));
  const o = ok(await w.call(fd(S.orgId), "POST", "/v1/waitlist/offers", { slotRef: "s0", serviceRef: "dental_cleaning", startsAt: iso("11"), endsAt: iso("11", "45") }));
  assert.equal(o.sent, false); assert.equal(o.messages[0].reason, "HUB_OFF"); assert.equal((await hub()).length, 0);
});

test("hub primary with messaging on: waitlist offer and review invitation are queued with catalogue templates and variables only; an unlinked patient is skipped", async () => {
  await setFlag("dental.comms_via_hub", true); await setFlag("dental.messaging", true);
  ok(await w.call(who.admin(S.orgId), "PUT", "/v1/config/dental/ORGANIZATION", { value: { commsHubMode: "primary", chairTurnoverMinutes: 15 }, reason: "hub test" }));
  ok(await w.call(fd(S.orgId), "POST", "/v1/waitlist", { entryId: "we1", patientRef: "hp1", serviceRef: "dental_consultation" }));
  const o = ok(await w.call(fd(S.orgId), "POST", "/v1/waitlist/offers", { slotRef: "s1", serviceRef: "dental_consultation", startsAt: iso("12"), endsAt: iso("12", "30") }));
  assert.equal(o.sent, true); const q = (await hub()).find((r: any) => r.purpose === "WAITLIST_OFFER");
  assert.equal(q.request.templateKey, "dental.waitlist_offer"); assert.deepEqual(Object.keys(q.request.variables).sort(), ["date", "org", "time"]); assert.equal(q.request.consent.basis, "OPTED_IN");
  assert.ok(!JSON.stringify(q.request).includes("Synthetic Person"), "no names in the hub request");
  ok(await w.call(fd(S.orgId), "POST", "/v1/appointments", { appointmentId: "hv1", patientRef: "hp1", chairId: "chair1", dentistId: "dr-1", reason: "x", start: iso("09"), end: iso("09", "30") }));
  ok(await w.call(fd(S.orgId), "POST", "/v1/appointments", { appointmentId: "hv2", patientRef: "hp2", chairId: "chair1", dentistId: "dr-2", reason: "x", start: iso("10"), end: iso("10", "30") }));
  assert.equal((await w.call(fd(S.orgId), "POST", "/v1/appointments/hv1/feedback-invite", {})).body.code, "INVALID_TRANSITION", "only after the visit");
  await w.db.system((c) => c.query("update appointments set state='COMPLETED' where org_id=$1 and id in ('hv1','hv2')", [S.orgId]));
  assert.equal(ok(await w.call(fd(S.orgId), "POST", "/v1/appointments/hv1/feedback-invite", {})).queued, "PRIMARY");
  assert.equal(ok(await w.call(fd(S.orgId), "POST", "/v1/appointments/hv2/feedback-invite", {})).reason, "UNREACHABLE");
  assert.equal((await hub()).filter((r: any) => r.purpose === "REVIEW_INVITATION")[0].request.templateKey, "dental.review_invitation");
  const rq = ok(await w.call(fd(S.orgId), "POST", "/v1/followups/queue", {})); assert.equal(typeof rq.planned, "number");
});

test("vertical events: OFF by default (nothing emitted); ON, holds, forms and pre-authorisations emit contract-valid events with ids only, queued for a connected practice", async () => {
  const f = fd(S.orgId); const sl = ok(await w.call(f, "GET", "/v1/booking/slots?serviceRef=dental_consultation&date=2027-02-11")).slots[3];
  ok(await w.call(f, "POST", "/v1/booking/holds", { holdId: "vh0", serviceRef: "dental_consultation", chairId: sl.chairId, startsAt: sl.startsAt }));
  assert.equal((await events("VerticalBookingHeld")).length, 0, "flag OFF: no event");
  const { dentalManifest } = await import("@kiorly/dental-domain"); const fl = dentalManifest.featureFlags.find((x) => x.key === "dental.vertical_events")!; assert.equal(fl.defaultOn, false); assert.equal(fl.launchLocked, true);
  const { FLAG_CATALOGUE } = await import("@kiorly/contracts") as unknown as { FLAG_CATALOGUE: { key: string; launchLocked: boolean; gateIds?: string[] }[] | Record<string, { key: string; launchLocked: boolean; gateIds?: string[] }> };
  const cat = (Array.isArray(FLAG_CATALOGUE) ? FLAG_CATALOGUE : Object.values(FLAG_CATALOGUE)).find((x) => x.key === "dental.vertical_events");
  assert.ok(cat, "contracts 1.64.0 catalogues dental.vertical_events"); assert.equal(cat!.launchLocked, true); assert.deepEqual(cat!.gateIds, ["VE-WC"]);
  await setFlag("dental.vertical_events", true);
  const s2 = ok(await w.call(f, "GET", "/v1/booking/slots?serviceRef=dental_consultation&date=2027-02-11")).slots[5];
  ok(await w.call(f, "POST", "/v1/booking/holds", { holdId: "vh1", serviceRef: "dental_consultation", chairId: s2.chairId, startsAt: s2.startsAt, patientRef: "hp1" }));
  ok(await w.call(f, "POST", "/v1/booking/holds/vh1/release", {}));
  const held = await events("VerticalBookingHeld"); assert.equal(held.length, 1); assert.equal(held[0].status, "PENDING", "queued for Kiorly: the practice is connected");
  assert.equal(held[0].event.payload.patientRef, "hp1"); assert.ok(!JSON.stringify(held[0].event).includes("Synthetic"));
  assert.equal((await events("VerticalBookingHoldResolved"))[0].event.payload.outcome, "RELEASED");
  const counsel = { ...who.admin(S.orgId), permissions: ["dental.view", "dental.consent.manage"] };
  ok(await w.call(counsel, "POST", "/v1/forms/templates", { templateRef: "q1", kind: "QUESTIONNAIRE", title: { en: "Q", ar: "س" }, fields: [{ id: "a", kind: "YES_NO", label: { en: "A?", ar: "أ؟" } }] }));
  ok(await w.call(counsel, "POST", "/v1/forms/templates/q1:v1/publish", { expectedRev: 1 }));
  ok(await w.call(f, "POST", "/v1/forms/submissions", { templateId: "q1:v1", submissionId: "fs1", patientRef: "hp1", answers: { a: true } }));
  const fsub = (await events("FormSubmitted"))[0].event.payload; assert.match(fsub.answersSha256, /^[a-f0-9]{64}$/); assert.equal(fsub.answers, undefined, "never the answers");
  const b = { ...who.viewer(S.orgId), permissions: ["dental.view", "dental.billing.view", "dental.billing.manage"] };
  ok(await w.call(b, "POST", "/v1/insurance/preauths", { preauthId: "pa-ev", patientRef: "hp1", payerId: "payer-x", items: [{ serviceRef: "crown", code: "D2740", amountMinor: 400_000 }] }));
  ok(await w.call(b, "POST", "/v1/insurance/preauths", { preauthId: "pa-ev", to: "SUBMITTED" }));
  assert.deepEqual((await events("InsuranceClaimStateChanged")).map((r: any) => r.event.payload.status), ["DRAFT", "SUBMITTED"]);
});
