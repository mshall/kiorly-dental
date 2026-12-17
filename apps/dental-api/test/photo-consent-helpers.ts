import { ok, who } from "./helpers.ts";
import type { World } from "./helpers.ts";

/** Approves the starter PHOTO_USE form (once per organisation) and signs a PHOTO_USE consent for the patient through the real API. */
export async function givePhotoConsent(w: World, orgId: string, patientRef: string, id: string, o: { guardian?: boolean } = {}): Promise<string> {
  const counsel = { ...who.viewer(orgId), userId: "counsel-1", permissions: ["dental.view", "dental.consent.manage"] };
  ok(await w.call(counsel, "POST", "/v1/consent-templates/seed", {}));
  const t = ok(await w.call(counsel, "GET", "/v1/consent-templates")).templates.find((x: any) => x.template.kind === "PHOTO_USE");
  if (!t) throw new Error("the starter PHOTO_USE consent template is missing");
  if (t.template.status === "DRAFT") ok(await w.call(counsel, "POST", `/v1/consent-templates/${t.id}/approve`, { legalReviewRef: "TEST-LEGAL-REVIEW" }));
  ok(await w.call(who.dentist(orgId), "POST", "/v1/consents", { consentId: id, patientRef, templateId: t.id, by: o.guardian ? "GUARDIAN" : "PATIENT", signerName: o.guardian ? "Test Guardian" : "Test Signer", ...(o.guardian ? { guardianRef: "guardian-9" } : {}), method: "TYPED", signature: "Test Signer", locale: "en" }));
  return id;
}

/** Withdraws a signed consent through the real API (the patient's right to withdraw). */
export async function withdrawPhotoConsent(w: World, orgId: string, id: string, reason = "patient withdrew photo use"): Promise<void> {
  ok(await w.call(who.dentist(orgId), "POST", `/v1/consents/${id}/withdraw`, { reason }));
}
