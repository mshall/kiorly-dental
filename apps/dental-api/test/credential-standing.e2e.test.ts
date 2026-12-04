// OB-30 (onboarding wave 3): the practice's credential register decides a dentist's clinical standing. A lapsed licence restricts ONLY that dentist's
// clinical writes (safety control, never a flag); reads and everyone else carry on. Four eyes on verification. ProviderCredentialStatusChanged events
// (contracts 1.72.0) only behind dental.credential_events (launch-locked OFF), ids, codes and dates only, validated against the contract (KX_CONTRACT_STRICT=1).
import test, { after, before } from "node:test";
import assert from "node:assert/strict";
import { buildSite, createWorld, ok, outbox, who } from "./helpers.ts";
import type { Site, World } from "./helpers.ts";

let w: World; let S: Site;
before(async () => { w = await createWorld(); S = await buildSite(w, { label: "cred" }); });
after(async () => { await w.close(); });

const DAY = 86_400_000;
const today = () => new Date(w.clock.t).toISOString().slice(0, 10);
const inDays = (n: number) => new Date(w.clock.t + n * DAY).toISOString().slice(0, 10);
const admin2 = (org: string) => ({ userId: "admin-2", orgId: org, role: "STAFF" as const, permissions: ["dental.view", "dental.admin"] });
const fd = (org: string) => ({ userId: "fd-1", orgId: org, role: "STAFF" as const, permissions: ["dental.view", "dental.front_desk", "dental.plan"] });
const licence = (id: string, staffRef: string, expiresOn: string) => ({ credentialId: id, staffRef, kind: "PROFESSIONAL_LICENCE", issuer: "Synthetic Syndicate", number: "SYN-000123", issuedOn: inDays(-400), expiresOn });
let n = 0;
/** A clinical write on a fresh patient (registered by the front desk, which no credential restricts). */
async function exam(org: string, dr = who.dentist(org)) {
  const ref = `p-ex-${++n}`;
  ok(await w.call(fd(org), "POST", "/v1/patients", { patientRef: ref, dob: "1990-01-01", profile: { fullName: "Synthetic Person", locale: "en", allergies: [], conditions: [], medications: [] } }));
  return w.call(dr, "POST", "/v1/exams", { examId: `ex-${n}`, patientRef: ref, dentition: "PERMANENT" });
}

test("four eyes: the admin who entered a licence cannot verify it; an unverified licence restricts no one (NOT_RECORDED)", async () => {
  ok(await w.call(who.admin(S.orgId), "POST", "/v1/credentials", licence("lic-4e", "dr-9", inDays(200))));
  const self = await w.call(who.admin(S.orgId), "POST", "/v1/credentials/lic-4e/verify", {});
  assert.deepEqual([self.status, self.body.code], [403, "FOUR_EYES_REQUIRED"]);
  assert.equal(ok(await w.call(who.admin(S.orgId), "GET", "/v1/credentials/standing/dr-9")).state, "NOT_RECORDED");
  ok(await w.call(who.dentist(S.orgId, { userId: "dr-9" }), "POST", "/v1/exams", { examId: "ex-unverified", patientRef: S.patient, dentition: "PERMANENT" }));
});

test("a lapsed licence restricts only that dentist's clinical writes; reads, other dentists and the front desk carry on; a verified renewal lifts it", async () => {
  ok(await w.call(who.admin(S.orgId), "POST", "/v1/credentials", licence("lic-1", "dr-1", inDays(30))));
  ok(await w.call(admin2(S.orgId), "POST", "/v1/credentials/lic-1/verify", {}));
  assert.equal(ok(await w.call(who.admin(S.orgId), "GET", "/v1/credentials/standing/dr-1")).state, "ALLOWED");
  ok(await exam(S.orgId), 200);
  const t0 = w.clock.t; w.clock.t += 31 * DAY; // the licence is now past its expiry date
  try {
    const st = ok(await w.call(who.admin(S.orgId), "GET", "/v1/credentials/standing/dr-1"));
    assert.equal(st.state, "RESTRICTED"); assert.deepEqual(st.lapsed.map((l: { credentialId: string; status: string }) => [l.credentialId, l.status]), [["lic-1", "EXPIRED"]]);
    const r = await exam(S.orgId);
    assert.deepEqual([r.status, r.body.code, r.body.key, r.body.scope], [403, "CREDENTIAL_LAPSED", "credential", "staff"]);
    assert.equal((await w.call(who.dentist(S.orgId), "GET", `/v1/patients/${S.patient}`)).status, 200, "reads are never restricted");
    ok(await exam(S.orgId, who.dentist(S.orgId, { userId: "dr-2" })), 200);
    ok(await w.call(fd(S.orgId), "POST", "/v1/patients", { patientRef: "p-cred-1", dob: "1990-01-01", profile: { fullName: "Synthetic Person", locale: "en", allergies: [], conditions: [], medications: [] } }));
    ok(await w.call(who.admin(S.orgId), "POST", "/v1/credentials", licence("lic-1b", "dr-1", inDays(365))));
    assert.equal((await exam(S.orgId)).status, 403, "an unverified renewal does not lift the restriction");
    ok(await w.call(admin2(S.orgId), "POST", "/v1/credentials/lic-1b/verify", {}));
    ok(await exam(S.orgId), 200);
  } finally { w.clock.t = t0; }
});

test("revoking a dentist's only valid licence restricts that dentist; a reason is required", async () => {
  ok(await w.call(who.admin(S.orgId), "POST", "/v1/credentials", licence("lic-3", "dr-3", inDays(300))));
  ok(await w.call(admin2(S.orgId), "POST", "/v1/credentials/lic-3/verify", {}));
  const dr3 = who.dentist(S.orgId, { userId: "dr-3" });
  ok(await exam(S.orgId, dr3), 200);
  assert.equal((await w.call(who.admin(S.orgId), "POST", "/v1/credentials/lic-3/revoke", {})).status, 400);
  ok(await w.call(who.admin(S.orgId), "POST", "/v1/credentials/lic-3/revoke", { reason: "withdrawn by the issuer" }));
  assert.equal((await exam(S.orgId, dr3)).body.code, "CREDENTIAL_LAPSED");
});

test("events: nothing while dental.credential_events is off; when on, VERIFIED and a daily EXPIRING/EXPIRED each once, contract-valid, no licence number", async () => {
  const kinds = async () => (await outbox(w, S.orgId)).filter((r) => r.event.name === "ProviderCredentialStatusChanged" || r.event.type === "ProviderCredentialStatusChanged");
  assert.equal((await kinds()).length, 0, "flag off: the verifications above emitted nothing");
  assert.deepEqual(await w.app.st.credentialSweep().then((r: { emitted: number }) => r.emitted), 0);
  ok(await w.call(who.kiorly(S.orgId), "PUT", `/v1/admin/organizations/${S.orgId}/flags`, { flags: { "dental.credential_events": true }, gateEvidence: { "dental.credential_events": "TEST-GATE" } }));
  ok(await w.call(who.admin(S.orgId), "POST", "/v1/credentials", licence("lic-ev", "dr-ev", inDays(20))));
  ok(await w.call(admin2(S.orgId), "POST", "/v1/credentials/lic-ev/verify", {}));
  const sweep1 = await w.app.st.credentialSweep(); const sweep2 = await w.app.st.credentialSweep();
  assert.ok(sweep1.emitted >= 1, "the 30-day threshold of lic-ev is crossed"); assert.equal((await kinds()).filter((r) => JSON.stringify(r.event).includes("lic-ev")).length, 2, `VERIFIED + EXPIRING once (second sweep ${sweep2.emitted} is a replay)`);
  const rows = (await kinds()).filter((r) => JSON.stringify(r.event).includes("lic-ev"));
  const body = JSON.stringify(rows); assert.doesNotMatch(body, /SYN-000123|Synthetic Syndicate/, "never the licence number or issuer text");
  const statuses = rows.map((r) => (r.event.payload ?? r.event.data).status).sort(); assert.deepEqual(statuses, ["EXPIRING", "VERIFIED"]);
  const p = (rows[0]!.event.payload ?? rows[0]!.event.data); assert.deepEqual([p.product, p.subjectType, p.subjectRef, p.credentialKind, p.verificationSource], ["DENTAL", "PROFESSIONAL", "dr-ev", "PROFESSIONAL_LICENCE", "HUMAN"]);
  void today;
});
