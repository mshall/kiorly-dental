import { createHash } from "node:crypto";
import { DomainError, canonicalJson } from "@kiorly/vertical-framework";
import type { TreatmentPlan, PriceList } from "./treatment-plan.ts";

/**
 * Financial quotation for a treatment plan. It is the money offer only: accepting it records neither clinical acceptance of the plan nor consent to a
 * procedure, and nothing is charged. Prices come from the practice's own price list; an item without a price blocks the quotation instead of being free.
 */
export type QuotationStatus = "ISSUED" | "ACCEPTED" | "DECLINED" | "SUPERSEDED" | "WITHDRAWN";
export interface QuotationLine { itemId: string; code: string; phase: number; tooth?: number; unitMinor: number; discountMinor: number; totalMinor: number }
export interface QuotationContent { lines: QuotationLine[]; totalMinor: number; currency: string; planDigest: string; digest: string }

const sha = (v: unknown) => createHash("sha256").update(canonicalJson(v)).digest("hex");
/** The part of a plan a price depends on: which procedures, where, in which phase. */
export const quotedPlanDigest = (p: TreatmentPlan): string => sha(p.items.filter((i) => i.status !== "CANCELLED").map((i) => ({ id: i.id, code: i.procedureCode, tooth: i.tooth ?? null, phase: i.phase })));

export function buildQuotation(p: TreatmentPlan, prices: PriceList, discounts: Record<string, number> = {}): QuotationContent {
  const items = p.items.filter((i) => i.status !== "CANCELLED");
  if (!items.length) throw new DomainError("QUOTE_EMPTY", "the plan has nothing to quote");
  for (const id of Object.keys(discounts)) if (!items.some((i) => i.id === id)) throw new DomainError("QUOTE_DISCOUNT_INVALID", `${id} is not a quoted item`);
  const missing = items.filter((i) => !Number.isInteger(prices.pricesMinor[i.procedureCode])).map((i) => i.procedureCode);
  if (missing.length) throw new DomainError("QUOTE_PRICE_MISSING", `no price configured for ${[...new Set(missing)].join(", ")}`);
  const lines = items.map((i): QuotationLine => {
    const unit = prices.pricesMinor[i.procedureCode] as number; const off = discounts[i.id] ?? 0;
    if (!Number.isInteger(off) || off < 0 || off > unit) throw new DomainError("QUOTE_DISCOUNT_INVALID", `${i.id}: discount between zero and the price`);
    return { itemId: i.id, code: i.procedureCode, phase: i.phase, ...(i.tooth !== undefined ? { tooth: i.tooth } : {}), unitMinor: unit, discountMinor: off, totalMinor: unit - off };
  });
  const body = { lines, totalMinor: lines.reduce((a, l) => a + l.totalMinor, 0), currency: prices.currency, planDigest: quotedPlanDigest(p) };
  return { ...body, digest: sha(body) };
}
