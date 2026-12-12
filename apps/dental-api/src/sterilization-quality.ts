import { qualityMonitor as qm } from "@kiorex/engines";
import type { SterilizerCycle } from "@kiorly/dental-domain";

/**
 * Sterilization evidence checks (V5.1) on the shared qualityMonitor engine. Read-only and derived from RECORDED cycles only.
 * A finding is evidence for a person to review, never proof of compliance: the engine marks it so, and the output repeats it.
 * Rules here are a starting set (weekly biological indicator per sterilizer, chemical indicator on each recorded cycle) and need the practice's infection-control lead to confirm.
 */
export interface CycleRow { cycle: SterilizerCycle }

export function sterilizerRules(sterilizerIds: readonly string[]): qm.QualityRule[] {
  return sterilizerIds.flatMap((id) => [
    { id: `bi-weekly:${id}`, version: 1, product: "dental", title: `Biological indicator within 7 days (${id})`, severity: "CRITICAL" as const, requiresEvidence: "biological indicator result", maxAgeDays: 7, ownerRole: "infection-control-lead" },
    { id: `ci-recent:${id}`, version: 1, product: "dental", title: `Chemical indicator on the latest cycle (${id})`, severity: "HIGH" as const, requiresEvidence: "chemical indicator result", maxAgeDays: 2, ownerRole: "infection-control-lead" },
  ]);
}

export function sterilizerEvidence(cycles: readonly SterilizerCycle[]): qm.Evidence[] {
  const out: qm.Evidence[] = [];
  for (const c of cycles) {
    const on = c.startedAt.slice(0, 10);
    if (c.biologicalIndicator === "PASS" || c.biologicalIndicator === "FAIL") out.push({ ruleId: `bi-weekly:${c.sterilizerId}`, ref: c.id, on, passed: c.biologicalIndicator === "PASS" });
    if (c.chemicalIndicator === "PASS" || c.chemicalIndicator === "FAIL") out.push({ ruleId: `ci-recent:${c.sterilizerId}`, ref: c.id, on, passed: c.chemicalIndicator === "PASS" });
  }
  return out;
}

export function sterilizationQuality(cycles: readonly SterilizerCycle[], today: string) {
  const ids = [...new Set(cycles.map((c) => c.sterilizerId))].sort();
  const findings = qm.runChecks(sterilizerRules(ids), sterilizerEvidence(cycles), today);
  return { readOnly: true as const, notice: "Evidence review only. A passing finding is not proof of compliance.", sterilizers: ids, findings, summary: qm.summary(findings), capaCandidates: qm.capaCandidates(findings) };
}
