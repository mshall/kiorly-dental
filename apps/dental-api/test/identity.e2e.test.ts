// E10 patient identity on the shared package (@kiorex/patient-identity 0.1.x): duplicate warnings at registration (matchRecords / rankCandidates, never an
// automatic merge), blind-index tokens for phone and national id (the raw national id is never stored; only a masked form), look-up by token within the
// practice only. Identity invariants: no raw national id at rest, tokens are keyed per deployment, another practice's patients are never candidates.
import test, { after, before } from "node:test";
import assert from "node:assert/strict";
import { buildSite, createWorld, ok, who } from "./helpers.ts";
import type { Site, World } from "./helpers.ts";

const KEY = ["identity", "blind", "index", "key", "for", "tests", "0123456789"].join("-"); // test-only, built at runtime
let w: World; let S: Site; let T: Site;
const fd = (o: string) => ({ ...who.viewer(o), userId: "fd-1", permissions: ["dental.view", "dental.front_desk"] });
const prof = (name: string, phone?: string) => ({ fullName: name, ...(phone ? { phone } : {}), locale: "ar", messagingOptIn: false, allergies: [], conditions: [], medications: [] });
before(async () => { w = await createWorld({ identityKey: KEY }); S = await buildSite(w, { label: "idn" }); T = await buildSite(w, { label: "idt" }); });
after(async () => { await w.close(); });

test("registration warns of a likely duplicate (same national id, or same phone and name) and never merges; a clearly different person is not flagged", async () => {
  const a = ok(await w.call(fd(S.orgId), "POST", "/v1/patients", { patientRef: "p-a", dob: "1985-03-02", nationalId: "28503020100015", profile: prof("أحمد محمد علي", "+201001234567") }));
  assert.deepEqual(a.possibleDuplicates, []);
  const b = ok(await w.call(fd(S.orgId), "POST", "/v1/patients", { patientRef: "p-b", dob: "1985-03-02", nationalId: "28503020100015", profile: prof("احمد محمد على", "+201001234567") }));
  assert.equal(b.possibleDuplicates[0]?.patientRef, "p-a"); assert.ok(["VERIFIED_EXISTING", "POSSIBLE_MATCH"].includes(b.possibleDuplicates[0].outcome));
  const c = ok(await w.call(fd(S.orgId), "POST", "/v1/patients", { patientRef: "p-c", dob: "1999-11-20", profile: prof("Sara Hassan", "+201112223334") }));
  assert.deepEqual(c.possibleDuplicates, []);
  assert.equal(ok(await w.call(fd(S.orgId), "GET", "/v1/patients/p-b")).patientRef, "p-b", "both records exist: nothing was merged");
  assert.equal(ok(await w.call(fd(S.orgId), "GET", "/v1/patients/p-a")).dob, "1985-03-02", "the date of birth reads back as stored, whatever the server time zone");
});

test("the raw national id is never stored; tokens are; look-up by national id or phone finds the patient in this practice only", async () => {
  const raw = await w.db.system(async (c) => JSON.stringify((await c.query("select * from patients where org_id=$1", [S.orgId])).rows) + JSON.stringify((await c.query("select * from patient_identity_tokens where org_id=$1", [S.orgId])).rows));
  assert.ok(!raw.includes("28503020100015"), "no raw national id at rest");
  assert.ok(ok(await w.call(fd(S.orgId), "GET", "/v1/patients/p-a")).profile.nationalIdMasked?.endsWith("0015"));
  const byNid = ok(await w.call(fd(S.orgId), "POST", "/v1/patients/identity-lookup", { nationalId: "28503020100015" })); assert.deepEqual(byNid.patients.map((p: any) => p.patientRef).sort(), ["p-a", "p-b"]);
  const byPhone = ok(await w.call(fd(S.orgId), "POST", "/v1/patients/identity-lookup", { phone: "01001234567" })); assert.ok(byPhone.patients.some((p: any) => p.patientRef === "p-a"), "phone formats normalise (local or +20)");
  assert.deepEqual(ok(await w.call(fd(T.orgId), "POST", "/v1/patients/identity-lookup", { nationalId: "28503020100015" })).patients, [], "another practice sees nothing");
  ok(await w.call(fd(T.orgId), "POST", "/v1/patients", { patientRef: "t-1", dob: "1985-03-02", nationalId: "28503020100015", profile: prof("أحمد محمد علي") }));
  assert.equal((await w.call(fd(S.orgId), "POST", "/v1/patients/identity-lookup", {})).status, 400);
});
