import test, { after, before } from "node:test";
import assert from "node:assert/strict";
import type { objectStore, providerMalware } from "@kiorly/engines";
import { buildSite, createWorld, ok, who } from "./helpers.ts";
import type { World } from "./helpers.ts";
import { givePhotoConsent } from "./photo-consent-helpers.ts";

/** Wave 2 world-class rows, part 3: S12 staff credentials and alerts; S26 attachments in an object store (engines objectStore, malware scan fails closed). */
const objects = new Map<string, { bytes: Buffer; contentType: string }>(); let verdict: providerMalware.ScanResult["verdict"] = "CLEAN";
const store: objectStore.ObjectStorePort = {
  async health() { return { ok: true }; },
  async put(i) { objects.set(i.key, { bytes: i.bytes, contentType: i.contentType }); return {}; },
  async get(i) { return objects.get(i.key) ?? null; },
  async head(i) { const o = objects.get(i.key); return o ? { key: i.key, sizeBytes: o.bytes.length, contentType: o.contentType } : null; },
  async delete(i) { return { deleted: objects.delete(i.key) }; },
  async signedUrl(i) { return `https://objects.invalid/${i.key}?exp=${i.expiresSeconds}`; },
};
const scanner: providerMalware.MalwarePort = { async health() { return { ok: true }; }, async scan() { return { verdict }; } };
let w: World;
before(async () => { w = await createWorld({ objects: { store, scanner } }); });
after(async () => { await w.close(); });
const PNG = Buffer.concat([Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a]), Buffer.alloc(64, 7)]);
const fd = (org: string) => ({ ...who.viewer(org), userId: "fd-1", permissions: ["dental.view", "dental.front_desk"] });

test("S26 an attachment goes to the object store, not the database; the key names no patient; a tampered object is refused; an unscanned file is quarantined", async () => {
  const s = await buildSite(w, { label: "s26" }); const f = fd(s.orgId);
  await givePhotoConsent(w, s.orgId, s.patient, "c-photo-s26");
  const up = ok(await w.call(f, "POST", "/v1/attachments", { attachmentId: "ph1", patientRef: s.patient, kind: "PHOTO", filename: "smile.png", mime: "image/png", dataBase64: PNG.toString("base64") }));
  assert.equal(up.id, "ph1");
  const row = await w.db.system(async (c) => (await c.query("select data, object_key from attachments where org_id=$1 and id='ph1'", [s.orgId])).rows[0]);
  assert.equal(row.data, null, "no bytes in the database"); assert.ok(row.object_key.startsWith(`${s.orgId}/`)); assert.ok(!row.object_key.includes(s.patient), "no patient reference in the key");
  const res = await fetch(`${w.base}/v1/attachments/ph1/content`, { headers: { authorization: `Bearer ${w.tokens.sign(who.viewer(s.orgId), 60)}` } });
  assert.equal(res.status, 200); assert.deepEqual(Buffer.from(await res.arrayBuffer()), PNG);
  objects.set(row.object_key, { bytes: Buffer.concat([PNG, Buffer.from([1])]), contentType: "image/png" });
  assert.notEqual((await fetch(`${w.base}/v1/attachments/ph1/content`, { headers: { authorization: `Bearer ${w.tokens.sign(who.viewer(s.orgId), 60)}` } })).status, 200, "hash mismatch is refused");
  verdict = "UNKNOWN";
  const q = await w.call(f, "POST", "/v1/attachments", { attachmentId: "ph2", patientRef: s.patient, kind: "PHOTO", filename: "x.png", mime: "image/png", dataBase64: PNG.toString("base64") });
  assert.equal(q.body.code, "UPLOAD_QUARANTINED"); verdict = "CLEAN";
  assert.equal((await w.db.system(async (c) => (await c.query("select count(*)::int n from attachments where org_id=$1 and id='ph2'", [s.orgId])).rows[0])).n, 0);
});

test("S12 credentials: recorded unverified, verified by another person (self-verification and the enterer refused), number masked, expiry alerts only with the flag", async () => {
  const s = await buildSite(w, { label: "s12" }); const a = who.admin(s.orgId);
  const c = ok(await w.call(a, "POST", "/v1/credentials", { credentialId: "lic1", staffRef: "dr-1", kind: "PROFESSIONAL_LICENCE", issuer: "Synthetic Syndicate", number: "SYN-123456", expiresOn: "2027-03-01" }));
  assert.equal(c.state, "UNVERIFIED"); assert.equal(c.number, "••••3456");
  assert.equal((await w.call({ ...a, userId: "dr-1" }, "POST", "/v1/credentials/lic1/verify", {})).body.code, "CREDENTIAL_NOT_VERIFIABLE", "no self-verification");
  assert.equal((await w.call(a, "POST", "/v1/credentials/lic1/verify", {})).body.code, "FOUR_EYES_REQUIRED", "OB-30: the admin who entered it cannot verify it");
  assert.equal(ok(await w.call({ ...a, userId: "admin-2" }, "POST", "/v1/credentials/lic1/verify", {})).state, "VERIFIED");
  const list = ok(await w.call(a, "GET", "/v1/credentials")); assert.ok(!JSON.stringify(list).includes("SYN-123456"));
  const al = ok(await w.call(a, "GET", "/v1/credentials/alerts")); assert.equal(al.alerts.length, 1); assert.equal(al.alerts[0].level, "WARNING"); assert.equal(al.sent, false);
  ok(await w.call(who.kiorly(s.orgId), "PUT", `/v1/admin/organizations/${s.orgId}/flags`, { flags: { "dental.credential_alerts": false }, gateEvidence: {} }));
  assert.equal((await w.call(a, "GET", "/v1/credentials/alerts")).body.code, "FEATURE_DISABLED");
});

test("perio chart list for the staff app comparison: newest first, ids and versions only, patient-scoped and permissioned", async () => {
  const s = await buildSite(w, { label: "per" }); const dr = who.dentist(s.orgId);
  ok(await w.call(dr, "POST", "/v1/perio", { perioId: "pe1", patientRef: s.patient })); ok(await w.call(dr, "POST", "/v1/perio/pe1/sign", {}));
  ok(await w.call(dr, "POST", "/v1/perio", { perioId: "pe2", patientRef: s.patient }));
  const r = ok(await w.call(dr, "GET", `/v1/patients/${s.patient}/perio`));
  assert.deepEqual(r.charts.map((c: any) => [c.id, c.status]), [["pe2", "DRAFT"], ["pe1", "SIGNED"]]);
  assert.deepEqual(Object.keys(r.charts[0]).sort(), ["id", "status", "takenAt", "version"]);
  assert.deepEqual(ok(await w.call(dr, "GET", "/v1/patients/nobody/perio")).charts, []);
  assert.equal((await w.call({ ...who.viewer(s.orgId), permissions: [] }, "GET", `/v1/patients/${s.patient}/perio`)).status, 403);
});
