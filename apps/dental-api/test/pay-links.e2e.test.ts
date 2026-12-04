// S04 pay-by-link on Kiorly Pay (flag dental.kiorly_pay, OFF by default): billing staff make a link for one issued invoice; the payer opens it (practice,
// invoice number and amount only) and starts the payment through the Kiorly Pay patient flow, against a stand-in of the product API. Synthetic data only.
import test, { after, before } from "node:test";
import assert from "node:assert/strict";
import { createServer } from "node:http";
import type { AddressInfo } from "node:net";
import { randomUUID } from "node:crypto";
import { signControlPlaneRequest, verifyControlPlaneRequest, verifyWebhook } from "@kiorex/contracts";
import { createPayClient } from "@kiorex/pay-contract/client";
import { ALL_FLAGS, buildSite, createWorld, giveConsent, ok, who } from "./helpers.ts";
import type { Site, World } from "./helpers.ts";

const PRODUCT_KEY = "kiorly-dental", PRODUCT_SECRET = "synthetic-dental-product-secret-0123", CB = "synthetic-dental-callback-secret-0123456789";
const created: { amountMinor: number; subject: string }[] = []; const byKey = new Map<string, unknown>();
const pay = createServer((req, res) => {
  let body = ""; req.on("data", (x) => (body += x)); req.on("end", () => {
    const send = (s: number, o: unknown) => { res.statusCode = s; res.setHeader("content-type", "application/json"); res.end(JSON.stringify(o)); };
    if (!verifyControlPlaneRequest({ secret: PRODUCT_SECRET, method: req.method!, path: req.url!, body, headers: req.headers as never }).ok) return send(401, { code: "UNKNOWN_PRODUCT_KEY" });
    const key = `${req.url}|${req.headers["idempotency-key"]}`; if (byKey.has(key)) return send(201, byKey.get(key));
    const b = JSON.parse(body); const id = `pay_${randomUUID().slice(0, 8)}`; created.push({ amountMinor: b.amount.amountMinor, subject: b.subject.id });
    const out = { id, status: "REQUIRES_ACTION", amount: b.amount, refundedMinor: 0, captureMode: "AUTO", subject: b.subject, method: b.method, nextAction: { type: "redirect", url: `https://pay.example/checkout/${id}` }, createdAt: new Date().toISOString() };
    byKey.set(key, out); send(201, out);
  });
});
let w: World; let S: Site;
const bill = (o: string) => ({ ...who.viewer(o), userId: "bill-1", permissions: ["dental.view", "dental.billing.view", "dental.billing.manage"] });
const flag = (on: boolean) => w.db.system((c) => c.query("insert into flag_state(org_id,key,enabled,updated_by,gate_evidence) values($1,'dental.kiorly_pay',$2,'test','G-test') on conflict (org_id,key) do update set enabled=$2", [S.orgId, on]));
const pub = (path: string, body?: unknown) => fetch(`${w.base}/v1/public/pay-links/${path}`, body === undefined ? {} : { method: "POST", headers: { "content-type": "application/json" }, body: JSON.stringify(body) }).then(async (r) => ({ status: r.status, body: await r.json() as any }));
before(async () => {
  await new Promise<void>((r) => pay.listen(0, "127.0.0.1", () => r())); const url = `http://127.0.0.1:${(pay.address() as AddressInfo).port}`;
  w = await createWorld({ payClient: createPayClient({ baseUrl: url, productKey: PRODUCT_KEY, productSecret: PRODUCT_SECRET, signer: signControlPlaneRequest as never }) as never, payCallbackSecrets: [CB], payVerify: verifyWebhook, publicBaseUrl: "https://dental.example.test" } as never);
  S = await buildSite(w, { label: "plk", flags: [...ALL_FLAGS] }); const dr = who.dentist(S.orgId), b = bill(S.orgId);
  ok(await w.call(who.admin(S.orgId), "PUT", "/v1/config/fee-schedule", { currency: "EGP", pricesMinor: { "KD-EXAM": 30000, "KD-FILL-COMP": 80000 } }));
  ok(await w.call(dr, "POST", "/v1/plans", { planId: "pl-l", patientRef: S.patient, items: [{ id: "i1", procedureCode: "KD-EXAM", phase: 1 }] }));
  ok(await w.call(dr, "POST", "/v1/plans/pl-l/present", {})); await giveConsent(w, S.orgId, S.patient, "c-l"); ok(await w.call(dr, "POST", "/v1/plans/pl-l/accept", { by: "PATIENT", consentRef: "c-l" }));
  ok(await w.call(b, "POST", "/v1/invoices", { invoiceId: "inv-l", patientRef: S.patient, planId: "pl-l", itemIds: ["i1"] })); ok(await w.call(b, "POST", "/v1/invoices/inv-l/issue", {}));
  ok(await w.call(who.kiorly(S.orgId), "PUT", `/v1/platform/orgs/${S.orgId}/kiorly-pay`, { standaloneMerchantId: "m_dental_a", currency: "EGP", country: "EG", reason: "onboarded" }));
});
after(async () => { pay.close(); await w.close(); });

test("off by default: no link can be made and nothing reaches Kiorly Pay", async () => {
  const r = await w.call(bill(S.orgId), "POST", "/v1/invoices/inv-l/pay-links", {}); assert.equal(r.status, 403); assert.equal(r.body.key ?? r.body.code, r.body.key ? "dental.kiorly_pay" : "FEATURE_DISABLED"); assert.equal(created.length, 0);
});

test("with Kiorly Pay on: a link shows only what is due, starts the payment for that invoice once per attempt, and stops working when revoked, expired or switched off", async () => {
  await flag(true); const b = bill(S.orgId);
  const l = ok(await w.call(b, "POST", "/v1/invoices/inv-l/pay-links", { days: 2 })); assert.equal(l.sent, false); assert.match(l.url, /^https:\/\/dental\.example\.test\/app\/pay\.html#/);
  const token = l.url.split("#")[1]; const [org, tok] = [decodeURIComponent(token.split("/")[0]), token.split("/")[1]];
  const sh = await pub(`${org}/${tok}`); assert.equal(sh.status, 200, JSON.stringify(sh.body)); assert.deepEqual(Object.keys(sh.body).sort(), ["balanceMinor", "currency", "expiresAt", "invoiceNumber", "practice"]); assert.equal(sh.body.balanceMinor, 30000);
  assert.equal((await pub(`${org}/${tok.slice(0, -2)}xx`)).status, 404, "a wrong secret is refused"); assert.equal((await pub(`other_org/${tok}`)).status, 404);
  assert.equal((await pub(`${org}/${tok}/start`, { method: "card" })).body.code, "IDEMPOTENCY_KEY_REQUIRED");
  const s1 = await pub(`${org}/${tok}/start`, { method: "card", attemptKey: "attempt-0001" }); assert.equal(s1.status, 200, JSON.stringify(s1.body)); assert.match(s1.body.nextAction.url, /^https:\/\/pay\.example\//);
  const s2 = await pub(`${org}/${tok}/start`, { method: "card", attemptKey: "attempt-0001" }); assert.equal(s2.body.intentId, s1.body.intentId, "a retried attempt is the same payment");
  assert.deepEqual(created, [{ amountMinor: 30000, subject: "inv-l" }]);
  assert.equal((await pub(`${org}/${tok}/start`, { method: "card", attemptKey: "attempt-0002" })).body.code, "NOTHING_DUE", "a payment already started covers the balance");
  const links = ok(await w.call(b, "GET", "/v1/invoices/inv-l/pay-links")).links; assert.equal(links.length, 1); assert.equal(links[0].secretSha256, undefined, "the stored hash is never listed");
  await flag(false); assert.equal((await pub(`${org}/${tok}`)).status, 403); await flag(true);
  w.clock.t += 3 * 86_400_000; assert.equal((await pub(`${org}/${tok}`)).status, 404, "expired"); w.clock.t -= 3 * 86_400_000;
  ok(await w.call(b, "POST", `/v1/pay-links/${l.id}/revoke`, {})); assert.equal((await pub(`${org}/${tok}`)).status, 404, "revoked");
});
