// Shared Financial Intelligence + Business Action Center (@kiorly/engines 0.22.0) on Dental's own records: flag, permissions, tenant scope (real RLS),
// reconciliation against a hand-computed fixture, and every action command allowed and refused.
import test, { after, before } from "node:test";
import assert from "node:assert/strict";
import { ALL_FLAGS, buildSite, createWorld, giveConsent, ok, who } from "./helpers.ts";
import type { Site, World } from "./helpers.ts";

let w: World; let S: Site; let T: Site; let OFF: Site;
before(async () => {
  w = await createWorld();
  S = await buildSite(w, { label: "fi", flags: [...ALL_FLAGS, "dental.financial_intelligence"] }); T = await buildSite(w, { label: "fib", flags: [...ALL_FLAGS, "dental.financial_intelligence"] }); OFF = await buildSite(w, { label: "fioff" });
});
after(async () => { await w.close(); });

const as = (site: Site, userId: string, permissions: string[]) => ({ ...who.viewer(site.orgId), userId, permissions });
const admin = (id = "admin-1", site = S) => as(site, id, ["dental.view", "dental.admin", "dental.billing.view", "dental.billing.manage", "dental.assist"]);
const finance = () => as(S, "fin-1", ["dental.view", "dental.billing.view", "dental.billing.manage"]);
const reader = () => as(S, "read-1", ["dental.view", "dental.billing.view"]);
const cc = (p = admin()) => w.call(p, "GET", "/v1/fi/command-center");

test("fixture: one invoice with a discount and a part payment; a completed item never invoiced; a lot sold dearer than before", async () => {
  ok(await w.call(admin(), "PUT", "/v1/config/fee-schedule", { currency: "EGP", pricesMinor: { "KD-EXAM": 30000, "KD-FILL-COMP": 80000 } }));
  await giveConsent(w, S.orgId, "pt1", "c-fi");
  ok(await w.call(who.dentist(S.orgId), "POST", "/v1/plans", { planId: "fi-plan", patientRef: "pt1", items: [{ id: "i1", procedureCode: "KD-EXAM", phase: 1 }, { id: "i2", procedureCode: "KD-EXAM", phase: 1 }] }));
  ok(await w.call(who.dentist(S.orgId), "POST", "/v1/plans/fi-plan/present", {})); ok(await w.call(who.dentist(S.orgId), "POST", "/v1/plans/fi-plan/accept", { by: "PATIENT", consentRef: "c-fi" }));
  for (const i of ["i1", "i2"]) ok(await w.call(who.dentist(S.orgId), "POST", `/v1/plans/fi-plan/items/${i}/session`, {}));
  ok(await w.call(finance(), "POST", "/v1/invoices", { invoiceId: "fi-inv", patientRef: "pt1", planId: "fi-plan", itemIds: ["i1"] })); ok(await w.call(finance(), "POST", "/v1/invoices/fi-inv/issue", {}));
  ok(await w.call(finance(), "POST", "/v1/invoices/fi-inv/payments", { amountMinor: 10000, method: "CASH" }));
  for (const [lotId, unitCostMinor] of [["lot-old", 1000], ["lot-new", 1500]] as const) { w.clock.t += 60_000; ok(await w.call(admin(), "POST", "/v1/material-lots", { lotId, kind: "RESTORATIVE", name: "Composite", manufacturer: "Fixture", reference: "CA2", lot: lotId, qty: 5, unitCostMinor })); }
});

test("flag OFF: the feature does not exist, for reads and writes", async () => {
  // dental.financial_intelligence is GA default-ON; OFF is an explicit Kiorly-admin override.
  ok(await w.call(who.kiorly(OFF.orgId), "PUT", `/v1/admin/organizations/${OFF.orgId}/flags`, { flags: { "dental.financial_intelligence": false }, gateEvidence: {} }));
  const p = admin("admin-1", OFF);
  assert.equal((await cc(p)).status, 404); assert.equal((await w.call(p, "GET", "/v1/fi/actions")).status, 404); assert.equal((await w.call(p, "POST", "/v1/fi/detect", {})).status, 404);
});

test("command center: figures reconcile with the fixture and with the product's own command center; what is not recorded is not available", async () => {
  const d = ok(await cc()); const m = Object.fromEntries(d.sections.howIsBusiness.map((x: any) => [x.id, x]));
  const values = Object.values(m) as any[];
  assert.ok(values.some((x) => x.valueMinor === 30000 && x.sources.some((s: any) => s.sourceId === "fi-inv")), "booked revenue 300.00 traces to the invoice");
  assert.ok(values.some((x) => x.valueMinor === 10000), "collected 100.00");
  assert.ok(values.some((x) => x.valueMinor === 20000), "receivable 200.00");
  assert.ok(values.some((x) => x.status !== "OK" && x.valueMinor === null), "unrecorded sources show as not available, not zero");
  const own = ok(await w.call(admin(), "GET", "/v1/command-center")).metrics;
  assert.equal(own.find((x: any) => x.id === "revenue.booked").value, 30000); assert.equal(own.find((x: any) => x.id === "cash.collected").value, 10000);
  assert.ok(d.sections.needsAttention.some((f: any) => f.ruleId === "UNBILLED_SERVICE" && f.evidence[0].sourceId === "fi-plan:i2"), "the completed item without an invoice is found");
  assert.ok(d.sections.needsAttention.some((f: any) => f.ruleId === "SUPPLIER_PRICE_RISE"));
  assert.ok(d.notChecked.includes("DISCOUNT_EXCESS"), "no discount limit is recorded, so the rule is shown as not checked");
  assert.ok(!JSON.stringify(d).includes("Test Patient") && !JSON.stringify(d).includes("pt1"), "record ids only");
  const ar = ok(await w.call(admin(), "GET", "/v1/fi/command-center?locale=ar")); assert.equal(ar.dir, "rtl");
});

test("permissions and tenants: view only for billing roles; commands need rights; another practice sees nothing of this one", async () => {
  assert.equal((await cc(who.viewer(S.orgId))).status, 403); assert.equal((await cc(who.dentist(S.orgId))).status, 200, "the dentist role carries billing view");
  assert.equal((await w.call(reader(), "POST", "/v1/fi/detect", {})).status, 403);
  const first = ok(await w.call(finance(), "POST", "/v1/fi/detect", {})); assert.ok(first.created >= 2, JSON.stringify(first));
  const again = ok(await w.call(finance(), "POST", "/v1/fi/detect", {})); assert.equal(again.created, 0, "detection is idempotent per finding");
  const other = ok(await cc(admin("admin-1", T))); assert.equal(other.sections.actions.length, 0); assert.deepEqual(other.sections.needsAttention.map((f: any) => f.ruleId), ["RESOURCE_UNDERUSED"], "only its own idle chair, nothing of the first practice");
  assert.ok(ok(await w.call(admin("admin-1", T), "GET", "/v1/fi/actions")).actions.length === 0);
  const mine = ok(await w.call(reader(), "GET", "/v1/fi/actions")).actions;
  assert.equal((await w.call(admin("admin-1", T), "GET", `/v1/fi/actions/${mine[0].id}/events`)).status, 404);
  assert.equal((await w.call(admin("admin-1", T), "POST", `/v1/fi/actions/${mine[0].id}/commands`, { command: { type: "investigate" }, expectedVersion: mine[0].version })).status, 404);
  const seen = await w.db.tenant(T.orgId, (c) => c.query("select count(*)::int n from fi_action where org_id=$1", [S.orgId])); assert.equal(seen.rows[0].n, 0, "row level security");
});

test("closed loop: maker and checker differ, the assignee executes, the executor does not verify, a stale screen is refused, history is append-only", async () => {
  const item = ok(await w.call(admin(), "GET", "/v1/fi/actions")).actions.find((a: any) => a.ruleId === "UNBILLED_SERVICE");
  let v = item.version; const url = `/v1/fi/actions/${item.id}/commands`;
  const run = async (p: any, command: object, version = v) => { const r = await w.call(p, "POST", url, { command, expectedVersion: version }); if (r.status === 200) v = r.body.version; return r; };
  assert.equal((await run(reader(), { type: "investigate" })).status, 403);
  assert.equal((await run(admin(), { type: "approve" })).status, 409, "illegal transition");
  ok(await run(finance(), { type: "investigate" })); ok(await run(admin(), { type: "analyze", facts: ["no invoice"], causes: ["missed at checkout"] }));
  ok(await run(admin(), { type: "recommend", recommendation: "Raise the invoice" }));
  assert.equal((await run(admin(), { type: "approve" })).status, 403, "the recommender does not approve");
  assert.equal((await run(finance(), { type: "approve" })).status, 403, "finance has no approval right");
  ok(await run(admin("admin-2"), { type: "approve" }));
  assert.equal((await run(admin(), { type: "assign", assigneeId: "fin-1" }, v - 1)).status, 409, "stale version");
  ok(await run(admin(), { type: "assign", assigneeId: "fin-1" }));
  assert.equal((await run(admin("admin-2"), { type: "start" })).status, 403, "only the assignee starts");
  ok(await run(finance(), { type: "start" })); ok(await run(finance(), { type: "complete" }));
  assert.equal((await run(admin(), { type: "measure", method: "invoice raised", baselineMinor: 0, observedMinor: 30000 })).status, 400, "no invoice yet: a typed figure is not a result");
  ok(await w.call(finance(), "POST", "/v1/invoices", { invoiceId: "fi-inv2", patientRef: "pt1", planId: "fi-plan", itemIds: ["i2"] })); ok(await w.call(finance(), "POST", "/v1/invoices/fi-inv2/issue", {}));
  ok(await run(admin(), { type: "measure", method: "invoice raised", baselineMinor: 0, observedMinor: 1 }));
  assert.equal((await run(finance(), { type: "verify" })).status, 403);
  const done = ok(await run(admin("admin-2"), { type: "verify" })); assert.equal(done.status, "VERIFIED"); assert.equal(done.realisedMinor, 30000);
  const after_ = ok(await cc()); assert.equal(after_.sections.valueDelivered.verifiedRealisedMinor, 30000, "verified value is reported apart from estimates");
  const ev = ok(await w.call(reader(), "GET", `/v1/fi/actions/${item.id}/events`)).events; assert.ok(ev.length >= 9);
  await assert.rejects(w.db.pool.query("update fi_action_event set actor_id='x' where org_id=$1", [S.orgId]), /append-only/);
});
