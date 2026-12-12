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

/** Item payment states from which the amount is no longer open to recalculation: an invoice exists for it (so a new price list must not move it). */
export const BILLED_PAYMENT_STATES: readonly string[] = ["INVOICED", "PARTIALLY_PAID", "PAID"];
/** Lines of the previous quotation for items that are already billed. A later quotation keeps them as quoted; only the other lines are priced again. */
export function lockedLines(p: TreatmentPlan, previous: QuotationLine[] | undefined): Record<string, QuotationLine> {
  const billed = new Set(p.items.filter((i) => BILLED_PAYMENT_STATES.includes(i.payment.state)).map((i) => i.id));
  return Object.fromEntries((previous ?? []).filter((l) => billed.has(l.itemId)).map((l) => [l.itemId, l]));
}

export function buildQuotation(p: TreatmentPlan, prices: PriceList, discounts: Record<string, number> = {}, locked: Record<string, QuotationLine> = {}): QuotationContent {
  const items = p.items.filter((i) => i.status !== "CANCELLED");
  if (!items.length) throw new DomainError("QUOTE_EMPTY", "the plan has nothing to quote");
  for (const id of Object.keys(discounts)) if (!items.some((i) => i.id === id)) throw new DomainError("QUOTE_DISCOUNT_INVALID", `${id} is not a quoted item`);
  for (const id of Object.keys(discounts)) if (locked[id] && discounts[id] !== locked[id]!.discountMinor) throw new DomainError("QUOTE_DISCOUNT_INVALID", `${id} is already billed; its quoted amount cannot change`);
  const missing = items.filter((i) => !locked[i.id] && !Number.isInteger(prices.pricesMinor[i.procedureCode])).map((i) => i.procedureCode);
  if (missing.length) throw new DomainError("QUOTE_PRICE_MISSING", `no price configured for ${[...new Set(missing)].join(", ")}`);
  const lines = items.map((i): QuotationLine => {
    if (locked[i.id]) return locked[i.id]!; // billed: keep exactly what was quoted and invoiced
    const unit = prices.pricesMinor[i.procedureCode] as number; const off = discounts[i.id] ?? 0;
    if (!Number.isInteger(off) || off < 0 || off > unit) throw new DomainError("QUOTE_DISCOUNT_INVALID", `${i.id}: discount between zero and the price`);
    return { itemId: i.id, code: i.procedureCode, phase: i.phase, ...(i.tooth !== undefined ? { tooth: i.tooth } : {}), unitMinor: unit, discountMinor: off, totalMinor: unit - off };
  });
  const body = { lines, totalMinor: lines.reduce((a, l) => a + l.totalMinor, 0), currency: prices.currency, planDigest: quotedPlanDigest(p) };
  return { ...body, digest: sha(body) };
}
