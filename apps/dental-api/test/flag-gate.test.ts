import test from "node:test";
import assert from "node:assert/strict";
import { effectiveFlags } from "../src/core.ts";

// G-P1-04: Dental flags are evaluated by the shared @kiorex/engines flagGate (same rules as every product).
test("a launch-locked flag is on only with gate evidence; an ordinary flag follows its row, else the manifest default; undeclared keys keep the row", () => {
  assert.equal(effectiveFlags([{ key: "dental.marketplace", enabled: true, gate_evidence: null }]).has("dental.marketplace"), false, "launch-locked without evidence stays off");
  assert.equal(effectiveFlags([{ key: "dental.marketplace", enabled: true, gate_evidence: "GATE-1" }]).has("dental.marketplace"), true);
  assert.equal(effectiveFlags([{ key: "dental.marketplace", enabled: false, gate_evidence: "GATE-1" }]).has("dental.marketplace"), false);
  assert.equal(effectiveFlags([{ key: "dental.custom_future", enabled: true }]).has("dental.custom_future"), true);
});

test("engines 0.13.1 orgScope: no Dental flag is edition- or pack-scoped in contracts; a scoped flag would be OFF for a Dental organisation (fail closed)", async () => {
  const { FLAG_CATALOGUE } = await import("@kiorex/contracts") as unknown as { FLAG_CATALOGUE: { key: string; orgScope?: unknown }[] | Record<string, { key: string; orgScope?: unknown }> };
  const cat = Array.isArray(FLAG_CATALOGUE) ? FLAG_CATALOGUE : Object.values(FLAG_CATALOGUE);
  assert.deepEqual(cat.filter((f) => f.key.startsWith("dental.") && f.orgScope).map((f) => f.key), []);
  const { flagGate } = await import("@kiorex/engines");
  const defs = [{ key: "x.scoped", dependsOn: [], launchLocked: false, orgScope: { editions: ["NURSE"] } }];
  const snap = { product: "kiorly-dental", version: 1, generatedAt: "1970-01-01T00:00:00.000Z", flags: [{ key: "x.scoped", launchLocked: false, gateSatisfied: true, values: { orgs: { org: "ON" as const } } }] };
  assert.equal(flagGate.isEnabled(snap as never, defs, "x.scoped", { orgId: "org", edition: "DENTAL", packs: [] }), false);
  assert.equal(flagGate.isEnabled(snap as never, defs, "x.scoped", { orgId: "org", edition: "NURSE", packs: [] }), true);
});
