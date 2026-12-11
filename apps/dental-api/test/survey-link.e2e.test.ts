// contracts 1.63.0 survey links: a review invitation carries a signed sv1 token (opaque survey reference, the practice's public name, no patient); Kiorex's
// one review form sends the 0-10 score back to POST /vertical/v1/surveys/{surveyRef}/responses, recorded as the visit's feedback (low score = complaint).
import test, { after, before } from "node:test";
import assert from "node:assert/strict";
import { signKiorlyRequest, verifySurveyToken } from "@kiorex/contracts";
import { buildSite, createWorld, iso, ok, who } from "./helpers.ts";
import type { Site, World } from "./helpers.ts";

const KEY = "kx_dental_vertical_test", SECRET = "synthetic-vertical-secret-0123456789", WH_KEY = "kd_dental_partner_test", WH_SECRET = "synthetic-dental-webhook-secret-0123456789";
let w: World; let S: Site;
const fd = (org: string) => ({ ...who.viewer(org), userId: "fd-1", permissions: ["dental.view", "dental.front_desk"] });
const setFlag = (key: string, on: boolean) => w.db.system((c) => c.query("insert into flag_state(org_id,key,enabled,updated_by,gate_evidence) values($1,$2,$3,'test','G-test') on conflict (org_id,key) do update set enabled=$3", [S.orgId, key, on]));
async function respond(surveyRef: string, body: unknown, org = S.orgId) {
  const path = `/vertical/v1/surveys/${surveyRef}/responses`; const raw = JSON.stringify(body);
  const r = await fetch(`${w.base}${path}`, { method: "POST", headers: { "content-type": "application/json", ...signKiorlyRequest({ clientKey: KEY, clientSecret: SECRET, method: "POST", path, body: raw }).headers, "X-Kiorly-Org-Ref": org }, body: raw });
  return { status: r.status, body: await r.json() as any };
}
before(async () => {
  w = await createWorld({ verticalClients: [{ clientKey: KEY, secret: SECRET }], surveySigning: { clientKey: WH_KEY, secret: WH_SECRET } });
  S = await buildSite(w, { label: "svl", kiorex: "CONNECTED" });
  ok(await w.call(fd(S.orgId), "POST", "/v1/patients", { patientRef: "sp1", dob: "1990-01-01", profile: { fullName: "Synthetic Person", locale: "ar", messagingOptIn: true, allergies: [], conditions: [], medications: [] } }));
  await w.db.system((c) => c.query("insert into patient_links(org_id,kiorex_user_ref,patient_ref) values($1,'kxu-sp1','sp1')", [S.orgId]));
  await setFlag("dental.comms_via_hub", true); await setFlag("dental.messaging", true);
  ok(await w.call(who.admin(S.orgId), "PUT", "/v1/config/dental/ORGANIZATION", { value: { commsHubMode: "primary", chairTurnoverMinutes: 15 }, reason: "survey test" }));
  for (const id of ["sv1a", "sv1b"]) ok(await w.call(fd(S.orgId), "POST", "/v1/appointments", { appointmentId: id, patientRef: "sp1", chairId: "chair1", dentistId: `dr-${id}`, reason: "x", start: iso(id === "sv1a" ? "09" : "11"), end: iso(id === "sv1a" ? "09" : "11", "30") }));
  await w.db.system((c) => c.query("update appointments set state='COMPLETED' where org_id=$1", [S.orgId]));
});
after(async () => { await w.close(); });

test("the review invitation carries a signed sv1 link: opaque survey reference and the practice's name, nothing about the patient; re-inviting reuses the survey", async () => {
  const inv = ok(await w.call(fd(S.orgId), "POST", "/v1/appointments/sv1a/feedback-invite", {})); assert.equal(inv.queued, "PRIMARY"); assert.match(inv.surveyRef, /^sv-/);
  const q = (await w.db.system((c) => c.query("select request from comms_outbox where org_id=$1 and purpose='REVIEW_INVITATION'", [S.orgId]))).rows[0].request;
  assert.equal(q.templateKey, "dental.review_invitation"); assert.deepEqual(Object.keys(q.variables).sort(), ["link", "org"]);
  const v = verifySurveyToken(q.variables.link, [WH_SECRET]); assert.equal(v.ok, true);
  if (v.ok) { assert.equal(v.claims.product, "DENTAL"); assert.equal(v.claims.clientKey, WH_KEY); assert.equal(v.claims.surveyRef, inv.surveyRef); assert.equal(v.claims.locale, "ar"); }
  const claims = Buffer.from(q.variables.link.slice(3, -43), "base64url").toString(); for (const s of ["sp1", "sv1a", "Synthetic Person"]) assert.ok(!claims.includes(s), `no ${s} in the token`);
  assert.deepEqual(q.deepLink, { kind: "SURVEY" }, "the SURVEY kind with no ref: the hub builds the link from variables.link (the token never goes in the 128-character ref)");
  assert.equal(verifySurveyToken(q.variables.link, ["some-other-secret-0000000000"]).ok, false);
  assert.equal(ok(await w.call(fd(S.orgId), "POST", "/v1/appointments/sv1a/feedback-invite", {}, { key: "re-invite-1" })).surveyRef, inv.surveyRef);
});

test("the score comes back signed: recorded once (same responseId replays, another is 409), a low score opens a complaint; bad input, unknown survey and flag off refused", async () => {
  const inv = ok(await w.call(fd(S.orgId), "POST", "/v1/appointments/sv1b/feedback-invite", {}));
  const body = { responseId: "resp-0001-abc", nps: 3, comment: "synthetic comment", answeredAt: "2027-02-10T09:00:00.000Z" };
  assert.equal((await respond(inv.surveyRef, { ...body, patientName: "x" })).status, 400, "only the contract's fields");
  assert.equal((await respond(inv.surveyRef, { ...body, nps: 11 })).status, 400);
  assert.equal((await respond("sv-unknown-ref", body)).status, 404);
  const r = await respond(inv.surveyRef, body); assert.equal(r.status, 200, JSON.stringify(r.body)); assert.deepEqual(r.body, { recorded: true, replayed: false });
  const rep = await respond(inv.surveyRef, body); assert.equal(rep.status, 200); assert.deepEqual(rep.body, { recorded: true, replayed: true }, "the same responseId replays");
  const again = await respond(inv.surveyRef, { ...body, responseId: "resp-0002-xyz" }); assert.equal(again.status, 409); assert.equal(again.body.code, "ALREADY_ANSWERED");
  const sum = ok(await w.call(who.admin(S.orgId), "GET", "/v1/feedback/summary")); assert.equal(sum.responses, 1); assert.equal(sum.complaints.length, 1);
  const bad = await fetch(`${w.base}/vertical/v1/surveys/${inv.surveyRef}/responses`, { method: "POST", headers: { "content-type": "application/json", "X-Kiorly-Org-Ref": S.orgId }, body: JSON.stringify(body) }); assert.equal(bad.status, 401, "unsigned");
  await setFlag("dental.feedback", false); const off = await respond(inv.surveyRef, body); assert.equal(off.status, 403); assert.equal(off.body.key, "dental.feedback"); await setFlag("dental.feedback", true);
});

test("no patient-facing Dental survey: the service identity cannot file feedback directly (patients use the Kiorly review form)", async () => {
  const svc = { userId: "kiorex-proxy", orgId: S.orgId, role: "SERVICE" as const, permissions: ["dental.patient_service"] };
  assert.equal((await w.call(svc, "POST", "/v1/feedback", { responseId: "fb-direct-1", appointmentId: "sv1a", patientRef: "sp1", answers: { nps: 9 } })).status, 403);
});

test("a practice with a long Arabic name still gets a signed survey link (contracts 1.68.0: up to 512 characters, orgName optional)", async () => {
  const ar = "عيادة الدكتور أحمد محمود لطب وتجميل الأسنان"; // 41 Arabic characters, a realistic practice name
  await w.db.system((c) => c.query("update organizations set name=$2 where id=$1", [S.orgId, ar]));
  ok(await w.call(fd(S.orgId), "POST", "/v1/appointments", { appointmentId: "sv1c", patientRef: "sp1", chairId: "chair1", dentistId: "dr-sv1c", reason: "x", start: iso("13"), end: iso("13", "30") }));
  await w.db.system((c) => c.query("update appointments set state='COMPLETED' where org_id=$1 and id='sv1c'", [S.orgId]));
  const r = await w.call(fd(S.orgId), "POST", "/v1/appointments/sv1c/feedback-invite", {});
  assert.equal(r.status, 200, JSON.stringify(r.body)); assert.equal(r.body.queued, "PRIMARY");
  const q = (await w.db.system((c) => c.query("select request from comms_outbox where org_id=$1 and purpose='REVIEW_INVITATION' order by created_at desc limit 1", [S.orgId]))).rows[0].request;
  assert.equal(verifySurveyToken(q.variables.link, [WH_SECRET]).ok, true);
});

async function rate(body: Record<string, unknown>, org = S.orgId) {
  const path = "/vertical/v1/ratings"; const raw = JSON.stringify(body);
  const r = await fetch(`${w.base}${path}`, { method: "POST", headers: { "content-type": "application/json", ...signKiorlyRequest({ clientKey: KEY, clientSecret: SECRET, method: "POST", path, body: raw }).headers, "X-Kiorly-Org-Ref": org }, body: raw });
  return { status: r.status, body: await r.json() as any };
}
test("ProviderRatingUpdated (contracts 1.67.0 via the KVF 1.9.0 route): latest per rating, duplicates and stale updates ignored, a low score opens an internal complaint, no text accepted", async () => {
  const base = { eventId: "rev-ev-0001", ratingId: `DENTAL:${S.orgId}`, providerType: "DENTAL", providerRef: S.orgId, average: 4.25, count: 8, distribution: { "1": 0, "2": 1, "3": 1, "4": 1, "5": 5 }, dimensions: { friendliness: 4.6, waiting: 3.9 }, updatedAt: "2027-02-10T09:00:00.000Z" };
  const first = await rate(base); assert.equal(first.status, 200, JSON.stringify(first.body)); assert.equal(first.body.recorded, true);
  assert.equal((await rate(base)).body.ignored, "DUPLICATE");
  assert.equal((await rate({ ...base, eventId: "rev-ev-0002", average: 1, updatedAt: "2027-02-10T08:00:00.000Z" })).body.ignored, "STALE");
  assert.equal((await rate({ ...base, eventId: "rev-ev-0003", comment: "free text" })).status, 400, "unknown fields (text) are refused");
  assert.equal((await rate({ ...base, eventId: "rev-ev-0004", providerType: "RADIOLOGY", ratingId: `RADIOLOGY:${S.orgId}` })).status, 400);
  assert.equal((await rate({ ...base, eventId: "rev-ev-0005", providerRef: "someone-else" })).status, 404);
  const low = await rate({ ...base, eventId: "rev-ev-0006", average: 3.9, count: 9, lowScoreReviewRef: "kxrev-opaque-1", updatedAt: "2027-02-10T10:00:00.000Z" }); assert.equal(low.body.recorded, true);
  const sum = ok(await w.call(who.admin(S.orgId), "GET", "/v1/feedback/summary"));
  assert.equal(sum.kiorexRatings.length, 1); assert.equal(sum.kiorexRatings[0].average, 3.9); assert.equal(sum.kiorexRatings[0].count, 9);
  assert.ok(sum.complaints.some((c: any) => c.source === "KIOREX_REVIEW" && c.reviewRef === "kxrev-opaque-1"));
  await setFlag("dental.feedback", false); assert.equal((await rate({ ...base, eventId: "rev-ev-0007" })).status, 403); await setFlag("dental.feedback", true);
});
