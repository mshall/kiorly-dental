// CLOSE-017/020 + FINAL-GAP-12: HMAC partner billing-subscriptions + adoption-signals.
import test, { before, after } from "node:test";
import assert from "node:assert/strict";
import { signKiorlyRequest, KIORLY_HEADERS } from "@kiorly/contracts";
import { buildSite, createWorld, who, ok, giveConsent, iso } from "./helpers.ts";
import type { World, Site } from "./helpers.ts";

const KEY = "plans-admin-test-key";
const SECRET = "plans-admin-test-secret-0123456789";

let w: World; let S: Site; let prevKey: string | undefined; let prevSecret: string | undefined;

const partnerGet = async (path: string, o: { key?: string; secret?: string } = {}) => {
  const signed = signKiorlyRequest({ clientKey: o.key ?? KEY, clientSecret: o.secret ?? SECRET, method: "GET", path, body: "" });
  const headers: Record<string, string> = { ...(signed.headers as Record<string, string>) };
  const res = await fetch(w.base + path, { method: "GET", headers });
  return { status: res.status, body: await res.json() as Record<string, unknown> };
};

before(async () => {
  prevKey = process.env.KIORLY_PLANS_ADMIN_CLIENT_KEY;
  prevSecret = process.env.KIORLY_PLANS_ADMIN_CLIENT_SECRET;
  process.env.KIORLY_PLANS_ADMIN_CLIENT_KEY = KEY;
  process.env.KIORLY_PLANS_ADMIN_CLIENT_SECRET = SECRET;
  w = await createWorld();
  S = await buildSite(w, { structure: "INDEPENDENT_ORGANIZATION", kiorex: "DISCONNECTED", label: "partner-bill" });
});
after(async () => {
  if (prevKey === undefined) delete process.env.KIORLY_PLANS_ADMIN_CLIENT_KEY; else process.env.KIORLY_PLANS_ADMIN_CLIENT_KEY = prevKey;
  if (prevSecret === undefined) delete process.env.KIORLY_PLANS_ADMIN_CLIENT_SECRET; else process.env.KIORLY_PLANS_ADMIN_CLIENT_SECRET = prevSecret;
  await w?.close();
});

test("billing-subscriptions: empty SoR is empty subscriptions (not DENTAL_SAAS_BILLING_SOR_NOT_BUILT)", async () => {
  const r = await partnerGet("/api/v1/marketplace/v1/billing-subscriptions?market=EG");
  assert.equal(r.status, 200, JSON.stringify(r.body));
  assert.equal(r.body.schema, "kiorly.dental-billing-read-snapshot.v1");
  assert.equal(r.body.product, "Kiorly Dental");
  assert.equal(r.body.owningRepo, "mshall/kiorly-dental");
  assert.ok(Array.isArray(r.body.subscriptions));
  assert.equal((r.body.subscriptions as unknown[]).length, 0);
  assert.equal(JSON.stringify(r.body).includes("DENTAL_SAAS_BILLING_SOR_NOT_BUILT"), false);
  assert.equal(JSON.stringify(r.body).includes("noSaasBillingSor"), false);
});

test("billing-subscriptions: activated org with plan price projects contracted_authoritative", async () => {
  const owner = { ...who.admin(S.orgId), permissions: ["dental.view", "dental.admin", "dental.billing.view"] };
  await w.app.setPlanPrice(who.kiorly(S.orgId), { edition: "DENTAL_PRO", marketCode: "EG", interval: "MONTHLY", amountMinor: 199900, currency: "EGP" });
  // Partner read stamps asOf = wall clock; test world clock is 2027 — backdate valid_from so the active price is visible at request time.
  await w.db.system((c) => c.query("update plan_prices set valid_from = now() - interval '1 day' where edition = 'DENTAL_PRO' and market_code = 'EG'"));
  await w.app.subscriptionPaymentMethod(owner, { tokenRef: "tok_partner", last4: "4242" });
  await w.app.subscriptionActivate(owner, { edition: "DENTAL_PRO", interval: "MONTHLY" });
  const r = await partnerGet("/api/v1/marketplace/v1/billing-subscriptions?market=EG");
  assert.equal(r.status, 200);
  const subs = r.body.subscriptions as { canonicalOrgId: string; revenueKind: string; contractedRecurringMinor: number; vertical: string }[];
  const mine = subs.find((s) => s.canonicalOrgId === S.orgId);
  assert.ok(mine, JSON.stringify(subs));
  assert.equal(mine.vertical, "DENTAL");
  assert.equal(mine.revenueKind, "contracted_authoritative");
  assert.equal(mine.contractedRecurringMinor, 199900);
});

test("adoption-signals: completed appointments aggregate without PHI", async () => {
  const fd = { ...who.admin(S.orgId), permissions: ["dental.view", "dental.admin", "dental.front_desk", "dental.billing.view"] };
  const dr = who.dentist(S.orgId);
  await giveConsent(w, S.orgId, S.patient, "c-adopt-1");
  ok(await w.call(fd, "POST", "/v1/appointments", {
    appointmentId: "ap-adopt-1", patientRef: S.patient, chairId: S.chair, dentistId: "dr-1",
    start: iso("09"), end: iso("09", "30"), reason: "cleaning",
  }));
  ok(await w.call(fd, "POST", "/v1/appointments/ap-adopt-1/events/confirm", {}));
  ok(await w.call(fd, "POST", "/v1/appointments/ap-adopt-1/events/check_in", {}));
  ok(await w.call(fd, "POST", "/v1/appointments/ap-adopt-1/events/seat", {}));
  ok(await w.call(dr, "POST", "/v1/appointments/ap-adopt-1/events/complete", {}));
  const r = await partnerGet("/api/v1/marketplace/v1/adoption-signals?market=EG&windowDays=90");
  assert.equal(r.status, 200);
  assert.equal(r.body.schema, "kiorly.adoption-signals-snapshot.v1");
  const signals = r.body.signals as { canonicalOrgId: string; workflowKind: string; workflowsInWindow: number }[];
  const mine = signals.find((s) => s.canonicalOrgId === S.orgId);
  assert.ok(mine, JSON.stringify(signals));
  assert.equal(mine.workflowKind, "DENTAL_VISIT_COMPLETED");
  assert.ok(mine.workflowsInWindow >= 1);
  assert.equal(JSON.stringify(r.body).includes("Test Patient"), false);
  assert.equal(JSON.stringify(r.body).includes(S.patient), false);
});

test("HMAC rejected without credentials / bad signature", async () => {
  const bad = await partnerGet("/api/v1/marketplace/v1/billing-subscriptions?market=EG", { secret: "x".repeat(32) });
  assert.equal(bad.status, 401);
  assert.equal(bad.body.code, "HMAC_REJECTED");
  const unsigned = await fetch(w.base + "/api/v1/marketplace/v1/billing-subscriptions?market=EG");
  assert.equal(unsigned.status, 401);
  void KIORLY_HEADERS;
});
