// D-0 (verification report 2026-12-04): every Kiorly-Connect write deadlocked: the write op held its idempotency lock and then saved through a second op on a
// new pooled transaction with the same key. Each write must finish quickly, show its own change in the answer, and stay idempotent.
import test, { after, before } from "node:test";
import assert from "node:assert/strict";
import { buildSite, createWorld, who } from "./helpers.ts";
import type { Site, World } from "./helpers.ts";

let w: World; let S: Site;
before(async () => { w = await createWorld(); S = await buildSite(w, { label: "kxc" }); });
after(async () => { await w.close(); });
async function timed(method: string, path: string, body: unknown, key: string) {
  const ac = new AbortController(); const t = setTimeout(() => ac.abort(), 5000);
  try {
    const r = await fetch(`${w.base}${path}`, { method, signal: ac.signal, headers: { "content-type": "application/json", authorization: `Bearer ${w.tokens.sign(who.admin(S.orgId), 60)}`, "idempotency-key": key }, body: JSON.stringify(body) });
    return { status: r.status, body: await r.json() as any };
  } catch (e) { if ((e as Error).name === "AbortError") assert.fail(`${method} ${path} did not answer within 5 s (deadlock)`); throw e; } finally { clearTimeout(t); }
}

test("Kiorly-Connect writes answer promptly, show their own change, and replay with the same key", async () => {
  const t = await timed("POST", "/v1/kiorly-connect/terms", { version: "2026-12" }, "kxc-terms-1"); assert.equal(t.status, 200, JSON.stringify(t.body));
  assert.equal(t.body.status, "CONSENTED"); assert.ok(t.body.terms, "the answer shows the terms just accepted");
  const p = await timed("PUT", "/v1/kiorly-connect/payout", { label: "Main account" }, "kxc-payout-1"); assert.equal(p.body.payoutLabel, "Main account");
  const l = await timed("POST", "/v1/kiorly-connect/licence", {}, "kxc-licence-1"); assert.equal(l.body.licenceRecorded, true);
  const again = await timed("POST", "/v1/kiorly-connect/terms", { version: "2026-12" }, "kxc-terms-1"); assert.equal(again.status, 200); assert.equal(again.body.status, "CONSENTED");
  assert.equal((await timed("PUT", "/v1/kiorly-connect/payout", { label: "12345678901" }, "kxc-payout-2")).status, 400, "account numbers are never stored");
});

// OB-30: the provider policy comes from the shared engine (providerOnboarding.adviceFor), not a local mapping.
test("provider policy: dentists need the Dental Syndicate credential; fixture verification opens no regulated or payout gate", async () => {
  const v = (await timed("GET", "/v1/kiorly-connect", undefined, "kxc-get-1")).body; const pp = v.providerPolicy;
  assert.ok(pp, JSON.stringify(v).slice(0, 300));
  const keys = pp.credentials.map((c: { key: string }) => c.key);
  assert.ok(keys.includes("dental_syndicate"), `dental syndicate credential required (N-5): ${keys}`);
  assert.ok(!keys.some((k: string) => /medical_syndicate/.test(k)), "dentists are not mapped to the Medical Syndicate");
  assert.equal(pp.regulatoryReview, "NEEDS_COUNSEL_REVIEW");
  assert.equal(pp.decisionRequired, true); assert.equal(pp.productionVerificationRequired, true);
  assert.equal(pp.governmentRegistryIntegration, "AWAITING_HUMAN_CONFIRMATION");
  assert.equal(pp.activationGates.regulatedClinical, false, "a recorded licence under FIXTURE verification never opens clinical activation");
  assert.equal(pp.activationGates.payoutEligibility, false);
});
