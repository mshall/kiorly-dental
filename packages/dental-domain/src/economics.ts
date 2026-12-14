/**
 * Dental procedure economics (V5 Part 8, "material and procedure economics"). Pure; money is integer minor units.
 * Unknown costs stay unknown: a procedure with a missing cost shows no margin, never a free one.
 * Revenue counts a procedure once: only the newest non-superseded quotation line for a plan item counts, and only when the item is completed.
 */

export interface CostedProcedure {
  /** Plan item id; the unit of de-duplication across quotation versions. */
  itemId: string;
  code: string;
  practitionerId: string;
  chairId: string;
  completed: boolean;
  /** Quotation lines for this item across versions, newest last; superseded or withdrawn versions are excluded by the caller. */
  quotedMinor: Array<{ quotationId: string; netMinor: number; status: "ACCEPTED" | "ISSUED" | "SUPERSEDED" | "WITHDRAWN" | "DECLINED" }>;
  /** Materials actually used, minor units; null when any used material has no recorded cost. */
  materialsMinor: number | null;
  /** Lab fee for prosthetic and similar work; null when the procedure needs a lab and none is priced, 0 when it needs none. */
  labMinor: number | null;
  chairMinutes: number | null;
  /** Professional compensation owed for this item, minor units; null when no compensation rule applies yet. */
  compensationMinor: number | null;
}

export interface EconomicsPolicy {
  /** Chair cost per minute as configured by the practice; null leaves chair time uncosted (stated, not zero). */
  chairCostPerMinuteMinor: number | null;
}

export interface ProcedureEconomics {
  itemId: string;
  code: string;
  revenueMinor: number;
  contributionMinor: number | null;
  /** Names every cost that was unknown, so a partial figure cannot read as complete. */
  missing: Array<"materials" | "lab" | "chairTime" | "compensation">;
  counted: boolean;
}

/** The one quotation line that supports revenue: the newest ACCEPTED line. An ISSUED, DECLINED or SUPERSEDED line never does. */
export function revenueLine(lines: CostedProcedure["quotedMinor"]): number {
  for (let i = lines.length - 1; i >= 0; i--) {
    const l = lines[i];
    if (l && l.status === "ACCEPTED") return l.netMinor;
  }
  return 0;
}

export function procedureEconomics(p: CostedProcedure, policy: EconomicsPolicy): ProcedureEconomics {
  if (!p.completed) return { itemId: p.itemId, code: p.code, revenueMinor: 0, contributionMinor: null, missing: [], counted: false };
  const revenue = revenueLine(p.quotedMinor);
  const missing: ProcedureEconomics["missing"] = [];
  if (p.materialsMinor == null) missing.push("materials");
  if (p.labMinor == null) missing.push("lab");
  if (p.chairMinutes == null || policy.chairCostPerMinuteMinor == null) missing.push("chairTime");
  if (p.compensationMinor == null) missing.push("compensation");
  const contribution = missing.length ? null
    : revenue - (p.materialsMinor as number) - (p.labMinor as number) - (p.chairMinutes as number) * (policy.chairCostPerMinuteMinor as number) - (p.compensationMinor as number);
  return { itemId: p.itemId, code: p.code, revenueMinor: revenue, contributionMinor: contribution, missing, counted: true };
}

export interface GroupEconomics { key: string; procedures: number; revenueMinor: number; contributionMinor: number | null; incomplete: number }

/** Groups never add an unknown as zero: a group with any incomplete procedure reports contribution over the complete ones and says how many were left out. */
export function groupEconomics(rows: Array<{ p: CostedProcedure; e: ProcedureEconomics }>, by: "code" | "practitionerId" | "chairId"): GroupEconomics[] {
  const g = new Map<string, GroupEconomics>();
  for (const { p, e } of rows) {
    if (!e.counted) continue;
    const k = p[by];
    const cur = g.get(k) ?? { key: k, procedures: 0, revenueMinor: 0, contributionMinor: 0, incomplete: 0 };
    cur.procedures += 1;
    cur.revenueMinor += e.revenueMinor;
    if (e.contributionMinor == null) cur.incomplete += 1;
    else cur.contributionMinor = (cur.contributionMinor as number) + e.contributionMinor;
    g.set(k, cur);
  }
  return [...g.values()].map((x) => (x.incomplete === x.procedures ? { ...x, contributionMinor: null } : x)).sort((a, b) => a.key.localeCompare(b.key));
}

/** Organisation config for procedure economics (stored under config key `procedure_economics`). */
export type CompensationRule =
  | { kind: "FIXED_MINOR"; code?: string; practitionerId?: string; amountMinor: number }
  | { kind: "REVENUE_BPS"; code?: string; practitionerId?: string; bps: number };

export interface ProcedureEconomicsConfig {
  chairCostPerMinuteMinor: number | null;
  compensationRules: CompensationRule[];
  /** Minimum open gap (minutes) listed on chair utilisation reports; default 30. */
  minGapMinutes: number;
}

export const PROCEDURE_ECONOMICS_CONFIG_DEFAULTS: ProcedureEconomicsConfig = {
  chairCostPerMinuteMinor: null,
  compensationRules: [],
  minGapMinutes: 30,
};

export function economicsPolicyFromConfig(c: ProcedureEconomicsConfig): EconomicsPolicy {
  return { chairCostPerMinuteMinor: c.chairCostPerMinuteMinor };
}

const ruleSpecificity = (r: CompensationRule) => (r.code ? 2 : 0) + (r.practitionerId ? 1 : 0);

/** First matching rule by specificity; null when no rule applies (contribution stays unknown, never zero). */
export function resolveCompensationMinor(code: string, practitionerId: string, revenueMinor: number, rules: readonly CompensationRule[]): number | null {
  const match = rules
    .filter((r) => (!r.code || r.code === code) && (!r.practitionerId || r.practitionerId === practitionerId))
    .sort((a, b) => ruleSpecificity(b) - ruleSpecificity(a))[0];
  if (!match) return null;
  return match.kind === "FIXED_MINOR" ? match.amountMinor : Math.round((revenueMinor * match.bps) / 10_000);
}

export function parseProcedureEconomicsConfig(raw: unknown): ProcedureEconomicsConfig {
  const o = raw && typeof raw === "object" ? (raw as Record<string, unknown>) : {};
  const chair = o.chairCostPerMinuteMinor;
  const chairCostPerMinuteMinor = chair === null || chair === undefined ? null : Number(chair);
  const minGap = o.minGapMinutes === undefined || o.minGapMinutes === null ? 30 : Number(o.minGapMinutes);
  const rules: CompensationRule[] = [];
  if (Array.isArray(o.compensationRules)) {
    for (const item of o.compensationRules) {
      if (!item || typeof item !== "object") continue;
      const r = item as Record<string, unknown>;
      const code = typeof r.code === "string" && r.code.trim() ? r.code.trim() : undefined;
      const practitionerId = typeof r.practitionerId === "string" && r.practitionerId.trim() ? r.practitionerId.trim() : undefined;
      if (r.kind === "FIXED_MINOR" && Number.isSafeInteger(r.amountMinor) && (r.amountMinor as number) >= 0) rules.push({ kind: "FIXED_MINOR", ...(code ? { code } : {}), ...(practitionerId ? { practitionerId } : {}), amountMinor: r.amountMinor as number });
      else if (r.kind === "REVENUE_BPS" && Number.isInteger(r.bps) && (r.bps as number) >= 0 && (r.bps as number) <= 10_000) rules.push({ kind: "REVENUE_BPS", ...(code ? { code } : {}), ...(practitionerId ? { practitionerId } : {}), bps: r.bps as number });
    }
  }
  return { chairCostPerMinuteMinor: chairCostPerMinuteMinor === null || Number.isNaN(chairCostPerMinuteMinor) ? null : chairCostPerMinuteMinor, compensationRules: rules, minGapMinutes: minGap };
}

export function validateProcedureEconomicsConfig(c: Partial<ProcedureEconomicsConfig>): string[] {
  const issues: string[] = [];
  if (c.chairCostPerMinuteMinor !== undefined && c.chairCostPerMinuteMinor !== null && (!Number.isSafeInteger(c.chairCostPerMinuteMinor) || c.chairCostPerMinuteMinor < 0 || c.chairCostPerMinuteMinor > 1_000_000)) issues.push("chairCostPerMinuteMinor");
  if (c.minGapMinutes !== undefined && (!Number.isInteger(c.minGapMinutes) || c.minGapMinutes < 1 || c.minGapMinutes > 240)) issues.push("minGapMinutes 1 to 240");
  if (c.compensationRules !== undefined) {
    if (!Array.isArray(c.compensationRules) || c.compensationRules.length > 200) issues.push("compensationRules: up to 200 rules");
    else for (const [i, r] of c.compensationRules.entries()) {
      if (r.code !== undefined && (typeof r.code !== "string" || !r.code.trim() || r.code.length > 30)) issues.push(`compensationRules[${i}].code`);
      if (r.practitionerId !== undefined && (typeof r.practitionerId !== "string" || !r.practitionerId.trim() || r.practitionerId.length > 80)) issues.push(`compensationRules[${i}].practitionerId`);
      if (r.kind === "FIXED_MINOR" && (!Number.isSafeInteger(r.amountMinor) || r.amountMinor < 0 || r.amountMinor > 1_000_000_000)) issues.push(`compensationRules[${i}].amountMinor`);
      if (r.kind === "REVENUE_BPS" && (!Number.isInteger(r.bps) || r.bps < 0 || r.bps > 10_000)) issues.push(`compensationRules[${i}].bps`);
      if (r.kind !== "FIXED_MINOR" && r.kind !== "REVENUE_BPS") issues.push(`compensationRules[${i}].kind`);
    }
  }
  return issues;
}
