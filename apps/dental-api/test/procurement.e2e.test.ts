// E27 procurement on the shared engine (@kiorly/engines procurement + makerChecker): purchase orders from the stock reorder list. Money invariants:
// integer minor units, the maker never approves, approvals by value tier, nothing ordered twice, receipt into stock, ordered vs received vs invoiced.
import test, { after, before } from "node:test";
import assert from "node:assert/strict";
import { buildSite, createWorld, ok, who } from "./helpers.ts";
import type { Site, World } from "./helpers.ts";

let w: World; let S: Site;
const maker = (o: string) => ({ ...who.admin(o), userId: "buyer-1" });
const checker = (o: string, id = "manager-1") => ({ ...who.admin(o), userId: id });
before(async () => {
  w = await createWorld(); S = await buildSite(w, { label: "proc" }); const a = who.admin(S.orgId);
  ok(await w.call(a, "POST", "/v1/inventory/items", { sku: "glove-m", name: "Gloves M", unit: "box", min: 10, max: 40 }));
  ok(await w.call(a, "POST", "/v1/inventory/items", { sku: "comp-a2", name: "Composite A2", unit: "syringe", min: 4, max: 12 }));
  ok(await w.call(a, "POST", "/v1/inventory/receipts", { sku: "glove-m", lotId: "L0", lotNo: "SYN-0", qty: 2, expiresOn: "2028-01-01" }));
});
after(async () => { await w.close(); });

test("a draft PO from the reorder list: only items below minimum, prices required, integer minor units, total computed by the engine", async () => {
  assert.equal((await w.call(maker(S.orgId), "POST", "/v1/purchase-orders", { poId: "po-1", supplierRef: "sup-a", prices: { "glove-m": 12.5 } })).status, 400, "prices are integer minor units");
  assert.equal((await w.call(maker(S.orgId), "POST", "/v1/purchase-orders", { poId: "po-1", supplierRef: "sup-a", prices: {} })).body.code, "PRICE_MISSING");
  const po = ok(await w.call(maker(S.orgId), "POST", "/v1/purchase-orders", { poId: "po-1", supplierRef: "sup-a", prices: { "glove-m": 15_000, "comp-a2": 90_000 } }));
  assert.equal(po.state, "DRAFT"); assert.deepEqual(po.lines.map((l: any) => [l.sku, l.qty]).sort(), [["comp-a2", 12], ["glove-m", 38]]);
  assert.equal(po.totalMinor, 38 * 15_000 + 12 * 90_000); assert.equal(po.requiredApprovals, 2, "over 5 000.00 needs two approvers");
  assert.equal((await w.call(maker(S.orgId), "POST", "/v1/purchase-orders", { poId: "po-1b", supplierRef: "sup-a", prices: { "glove-m": 15_000, "comp-a2": 90_000 } })).body.code, "ALREADY_ON_ORDER", "an item already on an open PO is not ordered twice");
});

test("maker-checker: the requester cannot approve; a person approves once; the tier decides when the PO is approved; a non-manager cannot approve", async () => {
  assert.equal((await w.call(maker(S.orgId), "POST", "/v1/purchase-orders/po-1/approve", {})).body.code, "MAKER_CANNOT_CHECK");
  assert.equal((await w.call({ ...who.viewer(S.orgId), userId: "clerk-9", permissions: ["dental.view", "dental.assist"] }, "POST", "/v1/purchase-orders/po-1/approve", {})).status, 403);
  const one = ok(await w.call(checker(S.orgId), "POST", "/v1/purchase-orders/po-1/approve", {})); assert.equal(one.state, "DRAFT"); assert.deepEqual(one.approvals, ["manager-1"]);
  assert.equal((await w.call(checker(S.orgId), "POST", "/v1/purchase-orders/po-1/approve", {}, { key: "approve-again-1" })).body.code, "ALREADY_APPROVED");
  const two = ok(await w.call(checker(S.orgId, "owner-1"), "POST", "/v1/purchase-orders/po-1/approve", {})); assert.equal(two.state, "APPROVED");
  assert.equal((await w.call(checker(S.orgId, "owner-2"), "POST", "/v1/purchase-orders/po-1/approve", {})).body.code, "NOT_PENDING");
});

test("receipt puts the goods into stock; the three-way match reports over-receipt, cost above order and invoice above received value, without blocking", async () => {
  const a = who.admin(S.orgId);
  { const r0 = await w.call(a, "POST", "/v1/purchase-orders/po-1/receipts", { receiptId: "rc-0", lines: [{ sku: "glove-m", qty: 1, unitMinor: 15_000, expiresOn: "2028-06-30" }] }, { key: "rc-draft" }); assert.equal(r0.status, 200, JSON.stringify(r0.body)); }
  const rc = ok(await w.call(a, "POST", "/v1/purchase-orders/po-1/receipts", { receiptId: "rc-1", lines: [{ sku: "glove-m", qty: 38, unitMinor: 15_000, expiresOn: "2028-06-30" }, { sku: "comp-a2", qty: 12, unitMinor: 95_000, expiresOn: "2028-06-30" }], invoiceTotalMinor: 2_000_000 }));
  const kinds = rc.match.problems.map((p: any) => p.kind).sort();
  assert.deepEqual(kinds, ["COST_ABOVE_PO", "INVOICE_ABOVE_RECEIVED_VALUE", "OVER_RECEIVED"].sort());
  assert.equal(rc.match.ok, false); assert.equal(rc.state, "INVOICED");
  const inv = ok(await w.call(a, "GET", "/v1/inventory")); assert.equal(inv.items.find((x: any) => x.sku === "glove-m").onHand, 2 + 1 + 38);
  assert.equal((await w.call(maker(S.orgId), "POST", "/v1/purchase-orders/po-9/receipts", { receiptId: "x", lines: [] })).status, 404);
});
