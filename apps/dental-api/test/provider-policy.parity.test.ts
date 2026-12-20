import { OPERATING_MODE_MARKETPLACE } from "../src/contract-wire.ts";
// OB-30 parity: Dental's provider policy now comes from @kiorly/engines providerOnboarding.adviceFor. This test keeps the removed local
// mapping (pack -> requirements -> seeded tasks -> risk -> gates) as the reference and proves the engine helper gives the same answer for
// every Dental Connect state on the same engine version. Only the policy version label differs: the engine names the resolved pack
// ("EG/*/*/*/*@1.1.0+EG/DENTAL/*/*/*@1.1.0") where the copy used the static pack name ("eg-provider-onboarding-1.1.0"); both are 1.1.0.
import test from "node:test";
import assert from "node:assert/strict";
import { providerOnboarding as po } from "@kiorly/engines";

const MARKETPLACE = ["REQUESTED", "CHANGES_REQUESTED", "APPROVED", "PAUSED"];
function removedLocalCopy(status: string, licenceRecorded: boolean, termsAccepted: boolean) {
  const pack = po.EGYPT_POLICY_PACK_V1; const marketplaceIntent = MARKETPLACE.includes(status);
  const operatingMode: po.OperatingMode = marketplaceIntent ? OPERATING_MODE_MARKETPLACE : "KIORLY_STANDALONE"; const organizationType: po.OrganizationType = "SINGLE_BRANCH";
  const req = po.requirementsFor(pack, { verticals: ["DENTAL"], organizationType, operatingMode });
  const draft = po.seedRequiredTasks({ applicationId: "dental-connect", countryCode: "EG", verticals: ["DENTAL"], organizationType, operatingMode, status: "CONFIGURATION_IN_PROGRESS", verificationMode: "FIXTURE",
    tasks: licenceRecorded ? { professional_licence: "SUBMITTED" } : {}, riskSignals: [], agreementsSigned: termsAccepted, subscriptionReady: true, payReady: false, workspaceProvisioned: true, marketplaceEligible: marketplaceIntent, policyVersion: pack.version }, pack);
  const risk = po.assessRisk(draft, pack);
  return { policyVersion: pack.version, operatingMode, organizationType, documents: req.documents.map((d) => ({ key: d.key, kind: d.kind, required: d.required })),
    credentials: req.credentials.map((c) => ({ key: c.key, kind: c.kind, required: c.required, ...(c.registry ? { registry: c.registry } : {}) })),
    activationGates: po.activationGates(draft, risk), risk, straightThroughEligible: po.straightThroughEligible(draft, pack) };
}
function viaEngine(status: string, licenceRecorded: boolean, termsAccepted: boolean) {
  const marketplaceIntent = MARKETPLACE.includes(status);
  return po.adviceFor({ verticals: ["DENTAL"], market: "EG", organizationType: "SINGLE_BRANCH", operatingMode: marketplaceIntent ? OPERATING_MODE_MARKETPLACE : "KIORLY_STANDALONE", status: "CONFIGURATION_IN_PROGRESS",
    verification: { verificationMode: "FIXTURE", tasks: licenceRecorded ? { professional_licence: "SUBMITTED" } : {}, agreementsSigned: termsAccepted, subscriptionReady: true, payReady: false, workspaceProvisioned: true, marketplaceEligible: marketplaceIntent } });
}

test("adviceFor gives the same Dental provider policy as the removed local copy for every Connect state", () => {
  let cases = 0;
  for (const status of ["DRAFT", "CONSENTED", ...MARKETPLACE]) for (const lic of [false, true]) for (const terms of [false, true]) {
    const a = viaEngine(status, lic, terms); const b = removedLocalCopy(status, lic, terms); const at = `${status} licence=${lic} terms=${terms}`;
    for (const k of ["operatingMode", "organizationType", "documents", "credentials", "activationGates", "risk", "straightThroughEligible"] as const) assert.deepEqual(a[k], b[k], `${k} differs at ${at}`);
    assert.match(a.policyVersion, /@1\.1\.0/); assert.match(b.policyVersion, /1\.1\.0$/); cases++;
  }
  assert.equal(cases, 24);
});
