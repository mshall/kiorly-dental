import { DomainError } from "@kiorly/vertical-framework";
import type { QuotationContent } from "./quotation.ts";

/**
 * Patient-readable treatment presentation (V5 Part 8, "digital treatment presentation").
 * Built only from a quotation (prices) and explanations the clinician approved: nothing is invented, nothing is priced that the quotation does not price.
 * Accepting a presentation records the money offer, not clinical consent; the notice keys below say so and the client must show them.
 */
export interface ApprovedExplanation {
  /** Plain-language explanation written or approved by the clinician, in the patient's language. */
  text: string;
  /** Clinician-approved alternatives; empty when the clinician listed none. The system never adds one. */
  alternatives: Array<{ text: string; /** Alternative is priced by its own quotation or not priced at all. */ quotationDigest?: string }>;
  /** Estimated visits, set by the clinician; absent stays absent. */
  visits?: number;
}

export interface PresentationItem { itemId: string; code: string; tooth?: number; explanation: string; alternatives: ApprovedExplanation["alternatives"]; priceMinor: number; discountMinor: number; netMinor: number; visits?: number }
export interface PresentationPhase { phase: number; items: PresentationItem[]; subtotalMinor: number }
export interface Presentation {
  quotationDigest: string;
  currency: string;
  phases: PresentationPhase[];
  totalMinor: number;
  notices: Array<"ACCEPTANCE_IS_NOT_CONSENT" | "PRICE_FOR_THIS_PLAN_ONLY" | "NOTHING_CHARGED_BY_ACCEPTING">;
  issuedBy: string;
}

export function buildPresentation(q: QuotationContent, explanations: Record<string, ApprovedExplanation>, issuedBy: string): Presentation {
  if (!issuedBy.trim()) throw new DomainError("PRESENT_CLINICIAN_REQUIRED", "a clinician must issue the presentation");
  const missing = [...new Set(q.lines.filter((l) => !explanations[l.code]?.text?.trim()).map((l) => l.code))];
  if (missing.length) throw new DomainError("PRESENT_EXPLANATION_MISSING", `no approved explanation for ${missing.join(", ")}`);
  const byPhase = new Map<number, PresentationItem[]>();
  for (const l of q.lines) {
    const e = explanations[l.code] as ApprovedExplanation;
    const item: PresentationItem = {
      itemId: l.itemId, code: l.code, ...(l.tooth !== undefined ? { tooth: l.tooth } : {}),
      explanation: e.text, alternatives: e.alternatives, priceMinor: l.unitMinor, discountMinor: l.discountMinor, netMinor: l.totalMinor,
      ...(e.visits !== undefined ? { visits: e.visits } : {}),
    };
    byPhase.set(l.phase, [...(byPhase.get(l.phase) ?? []), item]);
  }
  const phases = [...byPhase.entries()].sort((a, b) => a[0] - b[0]).map(([phase, items]) => ({ phase, items, subtotalMinor: items.reduce((a, i) => a + i.netMinor, 0) }));
  const total = phases.reduce((a, p) => a + p.subtotalMinor, 0);
  if (total !== q.totalMinor) throw new DomainError("PRESENT_TOTAL_MISMATCH", "the presentation total differs from the quotation");
  return { quotationDigest: q.digest, currency: q.currency, phases, totalMinor: total, notices: ["ACCEPTANCE_IS_NOT_CONSENT", "PRICE_FOR_THIS_PLAN_ONLY", "NOTHING_CHARGED_BY_ACCEPTING"], issuedBy };
}
