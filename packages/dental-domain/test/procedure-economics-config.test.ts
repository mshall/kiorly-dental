import test from "node:test";
import assert from "node:assert/strict";
import {
  parseProcedureEconomicsConfig,
  resolveCompensationMinor,
  validateProcedureEconomicsConfig,
  type CompensationRule,
} from "../src/economics.ts";

test("resolveCompensationMinor picks the most specific rule", () => {
  const rules: CompensationRule[] = [
    { kind: "FIXED_MINOR", amountMinor: 10_000 },
    { kind: "FIXED_MINOR", code: "D2740", amountMinor: 50_000 },
    { kind: "REVENUE_BPS", code: "D2740", practitionerId: "dr1", bps: 2000 },
  ];
  assert.equal(resolveCompensationMinor("D1110", "dr9", 100_000, rules), 10_000);
  assert.equal(resolveCompensationMinor("D2740", "dr9", 100_000, rules), 50_000);
  assert.equal(resolveCompensationMinor("D2740", "dr1", 100_000, rules), 20_000);
  assert.equal(resolveCompensationMinor("D9999", "dr1", 100_000, []), null);
});

test("parse and validate procedure economics config", () => {
  const c = parseProcedureEconomicsConfig({ chairCostPerMinuteMinor: 100, minGapMinutes: 45, compensationRules: [{ kind: "REVENUE_BPS", code: "X", bps: 500 }] });
  assert.equal(c.chairCostPerMinuteMinor, 100);
  assert.equal(c.minGapMinutes, 45);
  assert.equal(validateProcedureEconomicsConfig(c).length, 0);
  assert.ok(validateProcedureEconomicsConfig({ chairCostPerMinuteMinor: -1 }).includes("chairCostPerMinuteMinor"));
});