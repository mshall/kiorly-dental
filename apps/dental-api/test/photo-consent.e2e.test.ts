import test, { after, before } from "node:test";
import assert from "node:assert/strict";
import { buildSite, createWorld, giveConsent, ok, who } from "./helpers.ts";
import type { Resp, World } from "./helpers.ts";
import { givePhotoConsent, withdrawPhotoConsent } from "./photo-consent-helpers.ts";

/** W78: PHOTO_USE consent gates PHOTO-kind media (upload, download, compare); the other attachment kinds are untouched. */
let w: World;
before(async () => { w = await createWorld(); });
after(async () => { await w.close(); });

const PNG = Buffer.concat([Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a]), Buffer.alloc(64, 7)]).toString("base64");
const photo = (attachmentId: string, patientRef: string) => ({ attachmentId, patientRef, kind: "PHOTO", filename: `${attachmentId}.png`, mime: "image/png", dataBase64: PNG });
const att = (attachmentId: string, patientRef: string, kind: string, filename: string, mime: string, dataBase64: string) => ({ attachmentId, patientRef, kind, filename, mime, dataBase64 });
const xray = (attachmentId: string, patientRef: string) => att(attachmentId, patientRef, "XRAY_IMAGE", `${attachmentId}.png`, "image/png", PNG);
const dicomBytes = (() => { const b = Buffer.alloc(140, 1); b.write("DICM", 128, "latin1"); return b.toString("base64"); })();
const stlBytes = Buffer.from("solid test\nendsolid test\n").toString("base64");
const pdfBytes = Buffer.from("%PDF-1.4\n1 0 obj\n<<>>\nendobj\n").toString("base64");

/** Raw download: JSON errors are parsed, a 200 returns the stored bytes. */
async function content(orgId: string, id: string): Promise<Resp> {
  const res = await fetch(`${w.base}/v1/attachments/${id}/content`, { headers: { authorization: `Bearer ${w.tokens.sign(who.viewer(orgId), 60)}` } });
  if ((res.headers.get("content-type") ?? "").includes("application/json")) return { status: res.status, body: await res.json() };
  return { status: res.status, body: Buffer.from(await res.arrayBuffer()) };
}
const stored = async (orgId: string, id: string) => (await w.db.system(async (c) => (await c.query("select count(*)::int n from attachments where org_id=$1 and id=$2", [orgId, id])).rows[0])).n;

test("PHOTO media needs an active PHOTO_USE consent: upload, download and compare are blocked without it and after withdrawal; non-PHOTO kinds are unaffected", async () => {
  const s = await buildSite(w, { label: "pc" }); const dr = who.dentist(s.orgId), viewer = who.viewer(s.orgId);

  // No consent at all: a PHOTO upload is refused before anything is scanned, stored or recorded.
  const refused = await w.call(dr, "POST", "/v1/attachments", photo("p0", s.patient));
  assert.equal(refused.status, 422); assert.equal(refused.body.code, "PHOTO_CONSENT_REQUIRED");
  assert.equal(await stored(s.orgId, "p0"), 0, "a refused PHOTO upload stores no attachment row");

  // The other four kinds upload and download without any PHOTO_USE consent.
  ok(await w.call(dr, "POST", "/v1/attachments", xray("x1", s.patient)));
  ok(await w.call(dr, "POST", "/v1/attachments", att("dcm1", s.patient, "DICOM_FILE", "slice.dcm", "application/dicom", dicomBytes)));
  ok(await w.call(dr, "POST", "/v1/attachments", att("doc1", s.patient, "DOCUMENT", "form.pdf", "application/pdf", pdfBytes)));
  ok(await w.call(dr, "POST", "/v1/attachments", att("scan1", s.patient, "SCAN_3D", "arch.stl", "model/stl", stlBytes)));
  for (const id of ["x1", "dcm1", "doc1", "scan1"]) assert.equal((await content(s.orgId, id)).status, 200, `${id} is not gated by PHOTO_USE`);

  // A general treatment consent is not a photo-use consent.
  await giveConsent(w, s.orgId, s.patient, "c-general");
  assert.equal((await w.call(dr, "POST", "/v1/attachments", photo("p0b", s.patient))).body.code, "PHOTO_CONSENT_REQUIRED");

  // Signing PHOTO_USE unlocks PHOTO upload, download and compare.
  await givePhotoConsent(w, s.orgId, s.patient, "c-photo-1");
  ok(await w.call(dr, "POST", "/v1/attachments", photo("p1", s.patient)));
  w.clock.t += 60_000;
  ok(await w.call(dr, "POST", "/v1/attachments", photo("p2", s.patient)));
  const bytes = await content(s.orgId, "p1"); assert.equal(bytes.status, 200); assert.equal(bytes.body.toString("base64"), PNG);
  const cmp = ok(await w.call(viewer, "GET", `/v1/patients/${s.patient}/photo-compare?before=p1&after=p2`));
  assert.equal(cmp.before.id, "p1"); assert.equal(cmp.after.id, "p2");

  // Withdrawing it blocks new PHOTO uploads and access to PHOTOs stored while the consent was active.
  await withdrawPhotoConsent(w, s.orgId, "c-photo-1");
  const reup = await w.call(dr, "POST", "/v1/attachments", photo("p3", s.patient));
  assert.equal(reup.status, 422); assert.equal(reup.body.code, "PHOTO_CONSENT_REQUIRED"); assert.equal(await stored(s.orgId, "p3"), 0);
  const getAfter = await content(s.orgId, "p1"); assert.equal(getAfter.status, 422); assert.equal(getAfter.body.code, "PHOTO_CONSENT_REQUIRED");
  const cmpAfter = await w.call(viewer, "GET", `/v1/patients/${s.patient}/photo-compare?before=p1&after=p2`);
  assert.equal(cmpAfter.status, 422); assert.equal(cmpAfter.body.code, "PHOTO_CONSENT_REQUIRED");

  // Non-PHOTO media stays available: download and compare of XRAY_IMAGE, plus uploads of every other kind.
  ok(await w.call(dr, "POST", "/v1/attachments", xray("x2", s.patient)));
  assert.equal((await content(s.orgId, "x1")).status, 200, "XRAY_IMAGE download is not gated by PHOTO_USE");
  assert.equal((await content(s.orgId, "doc1")).status, 200, "DOCUMENT download is not gated by PHOTO_USE");
  ok(await w.call(viewer, "GET", `/v1/patients/${s.patient}/photo-compare?before=x1&after=x2`));
  ok(await w.call(dr, "POST", "/v1/attachments", xray("x3", s.patient)));

  // Signing a fresh PHOTO_USE consent after the withdrawal restores upload, download and compare of the earlier PHOTOs.
  await givePhotoConsent(w, s.orgId, s.patient, "c-photo-2");
  assert.equal((await content(s.orgId, "p1")).status, 200);
  ok(await w.call(dr, "POST", "/v1/attachments", photo("p4", s.patient)));
  ok(await w.call(viewer, "GET", `/v1/patients/${s.patient}/photo-compare?before=p1&after=p4`));
});

test("the latest PHOTO_USE consent decides, and it only covers its own patient (a guardian-signed minor's consent does not unlock an adult's photos)", async () => {
  const s = await buildSite(w, { label: "pc2" }); const dr = who.dentist(s.orgId);

  // Consent given for the minor (by the guardian) does not authorise the adult's photos...
  await givePhotoConsent(w, s.orgId, s.minor, "c-kid", { guardian: true });
  assert.equal((await w.call(dr, "POST", "/v1/attachments", photo("n1", s.patient))).body.code, "PHOTO_CONSENT_REQUIRED");
  // ...while the minor's own PHOTO upload and download work.
  ok(await w.call(dr, "POST", "/v1/attachments", photo("k1", s.minor)));
  assert.equal((await content(s.orgId, "k1")).status, 200);

  // Two PHOTO_USE consents signed for the adult; the second is the latest.
  await givePhotoConsent(w, s.orgId, s.patient, "c-a");
  w.clock.t += 1_000;
  await givePhotoConsent(w, s.orgId, s.patient, "c-b");
  ok(await w.call(dr, "POST", "/v1/attachments", photo("m1", s.patient)));

  // Withdrawing the latest consent ends photo use even though the older record was never withdrawn.
  await withdrawPhotoConsent(w, s.orgId, "c-b");
  const blocked = await content(s.orgId, "m1");
  assert.equal(blocked.status, 422); assert.equal(blocked.body.code, "PHOTO_CONSENT_REQUIRED");
  assert.equal((await w.call(dr, "POST", "/v1/attachments", photo("m2", s.patient))).body.code, "PHOTO_CONSENT_REQUIRED");

  // A new signature after the withdrawal is the latest consent again and restores access...
  w.clock.t += 1_000;
  await givePhotoConsent(w, s.orgId, s.patient, "c-c");
  assert.equal((await content(s.orgId, "m1")).status, 200);

  // ...withdrawing an older, already superseded record does not revoke the latest active consent...
  await withdrawPhotoConsent(w, s.orgId, "c-a");
  assert.equal((await content(s.orgId, "m1")).status, 200);

  // ...and withdrawing the latest one blocks again.
  await withdrawPhotoConsent(w, s.orgId, "c-c");
  assert.equal((await content(s.orgId, "m1")).body.code, "PHOTO_CONSENT_REQUIRED");
});
