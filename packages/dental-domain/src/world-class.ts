import { DomainError } from "@kiorly/vertical-framework";
import { procedure } from "./procedures.ts";
import { estimatePlan } from "./treatment-plan.ts";
import type { PriceList, TreatmentPlan } from "./treatment-plan.ts";

/**
 * Dental world-class rows (wave 2, D01-D09). Pure rules; persistence and gates live in the API. Nothing here moves money or sends a message.
 */

// ---------------------------------------------------------------------------------------------- D01 calendar move check
export interface CalendarBooking { id: string; chairId: string; dentistId: string; start: string; end: string; active: boolean }
export type MoveRefusal = "CHAIR_TAKEN" | "DENTIST_BUSY" | "OUTSIDE_HOURS" | "IN_THE_PAST" | "CHAIR_DOWN" | "NOT_MOVABLE";
/** Live check while dragging: the same rules the server applies when the drop is saved (chair with turnover, dentist, opening hours, equipment downtime). */
export function checkMove(m: { id: string; chairId: string; dentistId: string; start: string; end: string; state: string }, others: readonly CalendarBooking[], o: { turnoverMinutes: number; now: string; dayStart: string; dayEnd: string; downtime?: readonly { chairId: string; start: string; end: string }[] }): MoveRefusal[] {
  const out: MoveRefusal[] = []; const s = Date.parse(m.start), e = Date.parse(m.end), tail = o.turnoverMinutes * 60_000;
  if (!["BOOKED", "CONFIRMED"].includes(m.state)) out.push("NOT_MOVABLE");
  if (s < Date.parse(o.now)) out.push("IN_THE_PAST");
  if (s < Date.parse(o.dayStart) || e > Date.parse(o.dayEnd)) out.push("OUTSIDE_HOURS");
  for (const b of others) {
    if (!b.active || b.id === m.id) continue;
    const bs = Date.parse(b.start), be = Date.parse(b.end);
    if (b.chairId === m.chairId && s < be + tail && bs < e + tail) out.push("CHAIR_TAKEN");
    if (b.dentistId === m.dentistId && s < be && bs < e) out.push("DENTIST_BUSY");
  }
  for (const d of o.downtime ?? []) if (d.chairId === m.chairId && s < Date.parse(d.end) && Date.parse(d.start) < e) out.push("CHAIR_DOWN");
  return [...new Set(out)];
}
/** Colour group of a visit for the calendar (by the first procedure's category); shown with a text label too, never colour alone. */
export function visitColour(procedureCodes: readonly string[]): string { const p = procedureCodes.map((c) => procedure(c)).find(Boolean); return p ? p.category : "OTHER"; }

// ---------------------------------------------------------------------------------------------- D02 alternative plans
export interface PlanOption { planId: string; label: string; state: string; estimate: ReturnType<typeof estimatePlan>; sessions: number; itemCount: number }
/** Side-by-side comparison of alternative plans (option A/B/C) for one decision. Choosing one leaves the others DECLINED by the caller; no option is chosen by the software. */
export function compareOptions(options: readonly { plan: TreatmentPlan; label: string }[], prices: PriceList): PlanOption[] {
  if (options.length < 2 || options.length > 4) throw new DomainError("BAD_REQUEST", "compare 2 to 4 options");
  const patient = new Set(options.map((o) => o.plan.patientRef)); if (patient.size !== 1) throw new DomainError("BAD_REQUEST", "options belong to one patient");
  return options.map((o) => { const live = o.plan.items.filter((i) => i.status !== "CANCELLED"); return { planId: o.plan.id, label: o.label, state: o.plan.clinical.state, estimate: estimatePlan(o.plan, prices), sessions: live.reduce((a, i) => a + i.sessionsPlanned, 0), itemCount: live.length }; });
}
export const OPTION_LABELS = ["A", "B", "C", "D"] as const;

// ---------------------------------------------------------------------------------------------- D03 unscheduled treatment
export interface UnscheduledItem { planId: string; patientRef: string; itemId: string; procedureCode: string; acceptedAt: string | null; daysWaiting: number | null }
/** Items of accepted or in-progress plans that are still to do and have no future live appointment naming them. Oldest acceptance first. */
export function unscheduled(plans: readonly TreatmentPlan[], scheduledItemIds: ReadonlySet<string>, now: string): UnscheduledItem[] {
  const out: UnscheduledItem[] = [];
  for (const p of plans) {
    if (!["ACCEPTED", "IN_PROGRESS"].includes(p.clinical.state)) continue;
    for (const i of p.items) if ((i.status === "PLANNED" || i.status === "IN_PROGRESS") && !scheduledItemIds.has(`${p.id}:${i.id}`)) {
      const at = p.acceptance?.at ?? null; out.push({ planId: p.id, patientRef: p.patientRef, itemId: i.id, procedureCode: i.procedureCode, acceptedAt: at, daysWaiting: at ? Math.floor((Date.parse(now) - Date.parse(at)) / 86_400_000) : null });
    }
  }
  return out.sort((a, b) => (a.acceptedAt ?? "9").localeCompare(b.acceptedAt ?? "9"));
}
/** Case acceptance with its denominator: presented plans that were accepted (a zero denominator is no data, not 0 percent). */
export function caseAcceptance(plans: readonly TreatmentPlan[]): { accepted: number; presented: number; rate: number | null } {
  const presented = plans.filter((p) => !["DRAFT", "CANCELLED"].includes(p.clinical.state) && !(p.clinical.state === "SUPERSEDED" && !p.acceptedDigest)).length;
  const accepted = plans.filter((p) => !!p.acceptance).length;
  return { accepted, presented, rate: presented ? Math.round((accepted / presented) * 1000) / 10 : null };
}

// ---------------------------------------------------------------------------------------------- D04 provider splits (records only)
export interface SplitRule { providerRef: string; percentBps: number; basis: "COLLECTED" | "PRODUCED"; validFrom: string }
export interface ProviderLine { providerRef: string; producedMinor: number; collectedMinor: number }
/** Monthly statement lines: share = basis amount x percent, exact in minor units (floor), with the remainder kept by the practice. Nothing is paid out by the software. */
export function splitStatement(lines: readonly ProviderLine[], rules: readonly SplitRule[], periodEnd: string): { providerRef: string; basis: string; basisMinor: number; percentBps: number; shareMinor: number }[] {
  return lines.map((l) => {
    const r = rules.filter((x) => x.providerRef === l.providerRef && x.validFrom <= periodEnd).sort((a, b) => b.validFrom.localeCompare(a.validFrom))[0];
    if (!r) return { providerRef: l.providerRef, basis: "NONE", basisMinor: 0, percentBps: 0, shareMinor: 0 };
    if (!Number.isInteger(r.percentBps) || r.percentBps < 0 || r.percentBps > 10_000) throw new DomainError("BAD_REQUEST", "percent 0 to 100");
    const basisMinor = r.basis === "COLLECTED" ? l.collectedMinor : l.producedMinor;
    return { providerRef: l.providerRef, basis: r.basis, basisMinor, percentBps: r.percentBps, shareMinor: Math.floor((basisMinor * r.percentBps) / 10_000) };
  });
}

// ---------------------------------------------------------------------------------------------- D08 lab readiness before the fitting visit
export interface LabCase { id: string; state: string; dueAt: string; planId?: string; planItemIds: string[] }
export type LabReadiness = "READY" | "AT_RISK" | "LATE";
/** A fitting visit whose lab case is not received yet: AT_RISK if due within `warnDays` of the visit, LATE if due after the visit. */
export function labReadiness(visit: { start: string; planId?: string; itemIds: readonly string[] }, cases: readonly LabCase[], warnDays = 2): { caseId: string; status: LabReadiness }[] {
  const RECEIVED = new Set(["RECEIVED", "TRY_IN", "COMPLETED"]);
  return cases.filter((c) => c.planId && c.planId === visit.planId && c.planItemIds.some((i) => visit.itemIds.includes(i)) && !["CANCELLED", "REJECTED_BY_VENDOR"].includes(c.state)).map((c) => {
    if (RECEIVED.has(c.state)) return { caseId: c.id, status: "READY" as const };
    const due = Date.parse(c.dueAt), v = Date.parse(visit.start);
    return { caseId: c.id, status: due > v ? ("LATE" as const) : due > v - warnDays * 86_400_000 ? ("AT_RISK" as const) : ("READY" as const) };
  });
}

// ---------------------------------------------------------------------------------------------- D09 prescription templates (records only)
export interface RxTemplateItem { drug: string; strength?: string; dose: string; route: "ORAL" | "TOPICAL" | "RINSE" | "OTHER"; frequency: string; durationDays: number; instructions?: string }
/** Words that mark a controlled medicine: a template naming one is refused (controlled drugs stay OFF; the prescriber writes them by hand under their own rules). */
export const CONTROLLED_WORDS = ["tramadol", "codeine", "morphine", "fentanyl", "oxycodone", "pethidine", "diazepam", "midazolam", "alprazolam", "pregabalin", "ketamine", "nalbuphine"];
export function checkRxTemplate(t: { name: string; indication: string; items: readonly RxTemplateItem[] }): string[] {
  const out: string[] = []; if (!t.name?.trim() || t.name.length > 80) out.push("name up to 80 characters"); if (!t.indication?.trim()) out.push("indication");
  if (!t.items.length || t.items.length > 6) out.push("1 to 6 medicines");
  for (const i of t.items) { if (CONTROLLED_WORDS.some((w) => i.drug.toLowerCase().includes(w))) out.push(`${i.drug}: controlled medicines are not templated`); if (!Number.isInteger(i.durationDays) || i.durationDays < 1 || i.durationDays > 30) out.push(`${i.drug}: 1 to 30 days`); }
  return out;
}
/** Starter regimens a dental lead must review before use (status DRAFT until approved by a named person). */
export const STARTER_RX_TEMPLATES = [
  { name: "After extraction: pain relief", indication: "Post-extraction pain", items: [{ drug: "Ibuprofen", strength: "400 mg", dose: "1 tablet", route: "ORAL", frequency: "every 8 hours after food", durationDays: 3 }, { drug: "Paracetamol", strength: "500 mg", dose: "2 tablets", route: "ORAL", frequency: "every 6 hours if needed", durationDays: 3 }] },
  { name: "Dental abscess: antibiotic", indication: "Acute dental infection", items: [{ drug: "Amoxicillin", strength: "500 mg", dose: "1 capsule", route: "ORAL", frequency: "every 8 hours", durationDays: 5 }] },
  { name: "Gum care rinse", indication: "Gingival inflammation", items: [{ drug: "Chlorhexidine 0.12%", dose: "15 ml", route: "RINSE", frequency: "twice daily", durationDays: 7 }] },
] as const;
