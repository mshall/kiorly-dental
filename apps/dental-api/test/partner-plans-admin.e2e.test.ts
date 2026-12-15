// R10-15: HMAC commercial admin GET/POST /api/v1/marketplace/v1/plans[+ /prices].
// Synthetic amounts only — never Egypt production prices (FA-11).
import test, { before, after } from "node:test";
import assert from "node:assert/strict";
import { signKiorlyRequest } from "@kiorly/contracts";
import { createWorld, type World } from "./helpers.ts";

const KEY = "plans-admin-test-key";
const SECRET = "plans-admin-test-secret-0123456789";

let w: World; let prevKey: string | undefined; let prevSecret: string | undefined;

const partner = async (method: string, path: string, body?: unknown, o: { key?: string; secret?: string } = {}) => {
  const raw = body === undefined ? "" : JSON.stringify(body);
  const signed = signKiorlyRequest({ clientKey: o.key ?? KEY, clientSecret: o.secret ?? SECRET, method, path, body: raw });
  const headers: Record<string, string> = { ...(signed.headers as Record<string, string>) };
  if (raw) headers["content-type"] = "application/json";
  const res = await fetch(w.base + path, { method, headers, body: raw || undefined });
  return { status: res.status, body: await res.json() as Record<string, unknown> };
};

before(async () => {
  prevKey = process.env.KIORLY_PLANS_ADMIN_CLIENT_KEY;
  prevSecret = process.env.KIORLY_PLANS_ADMIN_CLIENT_SECRET;
  process.env.KIORLY_PLANS_ADMIN_CLIENT_KEY = KEY;
  process.env.KIORLY_PLANS_ADMIN_CLIENT_SECRET = SECRET;
  w = await createWorld();
});
after(async () => {
  if (prevKey === undefined) delete process.env.KIORLY_PLANS_ADMIN_CLIENT_KEY; else process.env.KIORLY_PLANS_ADMIN_CLIENT_KEY = prevKey;
  if (prevSecret === undefined) delete process.env.KIORLY_PLANS_ADMIN_CLIENT_SECRET; else process.env.KIORLY_PLANS_ADMIN_CLIENT_SECRET = prevSecret;
  await w?.close();
});

test("plans overview: empty prices, Dental editions (not Pharmacy PRO/CHAIN)", async () => {
  const r = await partner("GET", "/api/v1/marketplace/v1/plans");
  assert.equal(r.status, 200, JSON.stringify(r.body));
  assert.deepEqual(r.body.editions, ["LITE", "DENTAL_PRO"]);
  assert.ok(Array.isArray(r.body.prices));
  assert.equal((r.body.prices as unknown[]).length, 0);
});

test("unsigned / wrong secret → HMAC_REJECTED; wrong edition scope → INVALID_EDITION", async () => {
  const unsigned = await fetch(w.base + "/api/v1/marketplace/v1/plans");
  assert.equal(unsigned.status, 401);
  const bad = await partner("GET", "/api/v1/marketplace/v1/plans", undefined, { secret: "x".repeat(32) });
  assert.equal(bad.status, 401);
  assert.equal(bad.body.code, "HMAC_REJECTED");
  // Pharmacy edition PRO is wrong product scope for Dental SaaS catalogue
  const scope = await partner("POST", "/api/v1/marketplace/v1/plans/prices", {
    edition: "PRO", marketCode: "EG", interval: "MONTHLY", currency: "EGP", amount: "1.00",
    preview: true, actor: { id: "ops_test" },
  });
  assert.equal(scope.status, 400);
  assert.equal(scope.body.code, "INVALID_EDITION");
});

test("draft preview → approved publish (synthetic) → overview shows SET; idempotent on proposalId", async () => {
  const synthetic = {
    edition: "DENTAL_PRO", marketCode: "EG", interval: "MONTHLY", currency: "EGP",
    amount: "1.00", // synthetic fixture — not an Egypt production price
    actor: { id: "publisher_1" },
    approval: { proposalId: "kpp_synthetic_r10_15", proposedBy: "maker_1" },
  };
  const preview = await partner("POST", "/api/v1/marketplace/v1/plans/prices", { ...synthetic, approval: undefined, preview: true });
  assert.equal(preview.status, 200, JSON.stringify(preview.body));
  assert.equal(preview.body.preview, true);
  assert.equal(preview.body.supersedes, false);

  const pub = await partner("POST", "/api/v1/marketplace/v1/plans/prices", synthetic);
  assert.equal(pub.status, 200, JSON.stringify(pub.body));
  assert.equal(pub.body.published, true);
  assert.equal(pub.body.idempotent, false);
  const price = pub.body.price as { amount: string; edition: string; priceVersion: number };
  assert.equal(price.edition, "DENTAL_PRO");
  assert.equal(price.amount, "1.00");
  assert.equal(price.priceVersion, 1);

  const again = await partner("POST", "/api/v1/marketplace/v1/plans/prices", synthetic);
  assert.equal(again.status, 200);
  assert.equal(again.body.idempotent, true);

  const ov = await partner("GET", "/api/v1/marketplace/v1/plans");
  assert.equal(ov.status, 200);
  const rows = ov.body.prices as { edition: string; amount: string; validTo: string | null }[];
  assert.ok(rows.some((r) => r.edition === "DENTAL_PRO" && r.amount === "1.00" && r.validTo === null));
});

test("two-person rule: maker cannot publish own proposal", async () => {
  const r = await partner("POST", "/api/v1/marketplace/v1/plans/prices", {
    edition: "DENTAL_PRO", marketCode: "SA", interval: "MONTHLY", currency: "SAR", amount: "2.00",
    actor: { id: "same_person" },
    approval: { proposalId: "kpp_two_person", proposedBy: "same_person" },
  });
  assert.equal(r.status, 403);
  assert.equal(r.body.code, "TWO_PERSON_RULE");
});
