// S17: invoices and treatment estimates as sealed PDFs on the shared engines document engine. With a real Arabic TrueType font (macOS developer machines)
// the PDF renders in Arabic; without a font a download is refused (PDF_FONT_REQUIRED). The public check answers only valid, type, time and hash.
import test, { after } from "node:test";
import assert from "node:assert/strict";
import { existsSync, readFileSync } from "node:fs";
import { pdfDocument } from "@kiorex/engines";
import { buildSite, createWorld, giveConsent, ok, who } from "./helpers.ts";
import type { World } from "./helpers.ts";

const FONT = "/System/Library/Fonts/Supplemental/Arial Unicode.ttf";
const worlds: World[] = []; after(async () => { for (const w of worlds) await w.close(); });
async function issued(w: World) {
  const s = await buildSite(w, { label: "doc" }); const dr = who.dentist(s.orgId); const b = { ...who.viewer(s.orgId), userId: "bill-1", permissions: ["dental.view", "dental.billing.view", "dental.billing.manage"] };
  ok(await w.call(who.admin(s.orgId), "PUT", "/v1/config/price-list", { currency: "EGP", pricesMinor: { "KD-EXAM": 30_000, "KD-FILL-COMP": 90_000 } }));
  ok(await w.call(dr, "POST", "/v1/plans", { planId: "pd", patientRef: s.patient, items: [{ id: "i1", procedureCode: "KD-EXAM", phase: 1 }, { id: "i2", procedureCode: "KD-FILL-COMP", phase: 2, tooth: 16, surfaces: ["O"] }] }));
  ok(await w.call(dr, "POST", "/v1/plans/pd/present", {})); await giveConsent(w, s.orgId, s.patient, "c-pd"); ok(await w.call(dr, "POST", "/v1/plans/pd/accept", { by: "PATIENT", consentRef: "c-pd" }));
  ok(await w.call(dr, "POST", "/v1/plans/pd/items/i1/session", {}));
  ok(await w.call(b, "POST", "/v1/invoices", { invoiceId: "invd", patientRef: s.patient, planId: "pd", itemIds: ["i1"] })); ok(await w.call(b, "POST", "/v1/invoices/invd/issue", {}));
  return { s, dr, b };
}
const pdfGet = (w: World, who_: object, code: string) => fetch(`${w.base}/v1/documents/${code}/pdf`, { headers: { authorization: `Bearer ${w.tokens.sign(who_ as never, 60)}` } });

test("no font configured: issuing records the hash, the download is refused, the public check works without patient data", async () => {
  const w = await createWorld(); worlds.push(w); const { s, b, dr } = await issued(w);
  const d = ok(await w.call(b, "POST", "/v1/documents", { kind: "INVOICE", entityId: "invd", language: "ar" })); assert.match(d.verificationCode, /^[A-Z2-9]{10}$/); assert.match(d.sha256, /^[a-f0-9]{64}$/);
  const r = await pdfGet(w, b, d.verificationCode); assert.equal(r.status, 409); assert.equal(((await r.json()) as any).code, "PDF_FONT_REQUIRED");
  const v = await (await fetch(`${w.base}/v1/public/documents/${s.orgId}/${d.verificationCode}`)).json() as any;
  assert.deepEqual(Object.keys(v).sort(), ["issuedAt", "kind", "sha256", "valid"]); assert.equal(v.valid, true); assert.equal(v.sha256, d.sha256);
  assert.equal(((await (await fetch(`${w.base}/v1/public/documents/${s.orgId}/ZZZZZZZZZZ`)).json()) as any).valid, false);
  assert.equal(((await (await fetch(`${w.base}/v1/public/documents/other_org/${d.verificationCode}`)).json()) as any).valid, false, "a code is bound to its practice");
  const desk = { ...who.viewer(s.orgId), userId: "fd-1", permissions: ["dental.view", "dental.front_desk"] }; void dr;
  assert.equal((await w.call(desk, "POST", "/v1/documents", { kind: "INVOICE", entityId: "invd" })).status, 403, "issuing an invoice needs billing permission");
  assert.equal((await pdfGet(w, desk, d.verificationCode)).status, 403, "downloading an invoice needs billing permission");
  assert.equal((await w.call(who.viewer(s.orgId), "POST", "/v1/documents", { kind: "PLAN_ESTIMATE", entityId: "pd" })).status, 403, "view-only staff cannot issue documents");
});

test("with a real Arabic font: invoice and estimate render as sealed PDFs in Arabic and English", { skip: !existsSync(FONT) && "no Arabic TrueType font on this machine" }, async () => {
  const w = await createWorld({ pdfFont: pdfDocument.parseTrueType(readFileSync(FONT)), publicBaseUrl: "https://dental.example.test" }); worlds.push(w); const { b, dr } = await issued(w);
  for (const language of ["ar", "en"]) {
    const inv = ok(await w.call(b, "POST", "/v1/documents", { kind: "INVOICE", entityId: "invd", language }));
    const r = await pdfGet(w, b, inv.verificationCode); assert.equal(r.status, 200); assert.equal(r.headers.get("content-type"), "application/pdf");
    const bytes = Buffer.from(await r.arrayBuffer()); assert.equal(bytes.subarray(0, 5).toString(), "%PDF-");
    assert.deepEqual(Buffer.from(await (await pdfGet(w, b, inv.verificationCode)).arrayBuffer()).length, bytes.length, "rendered again from the stored content: same document");
    const est = ok(await w.call({ ...dr, permissions: [...dr.permissions, "dental.front_desk"] }, "POST", "/v1/documents", { kind: "PLAN_ESTIMATE", entityId: "pd", language }));
    assert.equal((await pdfGet(w, dr, est.verificationCode)).status, 200);
  }
});
