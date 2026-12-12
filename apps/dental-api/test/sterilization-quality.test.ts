import test from "node:test";
import assert from "node:assert/strict";
import type { SterilizerCycle } from "@kiorly/dental-domain";
import { sterilizationQuality } from "../src/sterilization-quality.ts";

const cyc = (o: Partial<SterilizerCycle>): SterilizerCycle => ({ id: "c1", sterilizerId: "s1", cycleNumber: 1, program: "134", startedAt: "2026-12-10T08:00:00Z", operatorId: "u", measured: { temperatureC: 134, holdMinutes: 4 }, chemicalIndicator: "PASS", biologicalIndicator: "PASS", ...o });

test("recent passing BI and chemical indicator pass; nothing opens a CAPA candidate", () => {
  const r = sterilizationQuality([cyc({})], "2026-12-12");
  assert.equal(r.summary.open, 0); assert.equal(r.capaCandidates.length, 0);
  assert.ok(r.findings.every((f) => f.proofOfCompliance === false));
});

test("a failed biological indicator is a critical open finding", () => {
  const r = sterilizationQuality([cyc({ biologicalIndicator: "FAIL" })], "2026-12-12");
  assert.equal(r.summary.critical >= 1, true); assert.ok(r.capaCandidates.length >= 1);
});

test("no biological indicator on record is missing evidence, never a pass", () => {
  const r = sterilizationQuality([cyc({ biologicalIndicator: "NOT_TESTED" })], "2026-12-12");
  const bi = r.findings.find((f) => f.ruleId === "bi-weekly:s1")!;
  assert.equal(bi.result, "MISSING_EVIDENCE");
});

test("an old biological indicator is stale", () => {
  const r = sterilizationQuality([cyc({ startedAt: "2026-11-20T08:00:00Z" })], "2026-12-12");
  assert.equal(r.findings.find((f) => f.ruleId === "bi-weekly:s1")!.result, "STALE_EVIDENCE");
});

test("each sterilizer is checked on its own", () => {
  const r = sterilizationQuality([cyc({}), cyc({ id: "c2", sterilizerId: "s2", biologicalIndicator: "NOT_TESTED" })], "2026-12-12");
  assert.equal(r.findings.find((f) => f.ruleId === "bi-weekly:s1")!.result, "PASS");
  assert.equal(r.findings.find((f) => f.ruleId === "bi-weekly:s2")!.result, "MISSING_EVIDENCE");
});
