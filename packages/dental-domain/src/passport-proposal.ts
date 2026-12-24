import { createHash } from "node:crypto";
import { DomainError, canonicalJson } from "@kiorly/vertical-framework";
import type { Appointment } from "./appointments.ts";
import { balance, invoiceState, invoiceTotal, paidNet } from "./billing.ts";
import type { Invoice } from "./billing.ts";
import { procedure } from "./procedures.ts";
import { quotedPlanDigest } from "./quotation.ts";
import type { QuotationLine } from "./quotation.ts";
import type { TreatmentPlan } from "./treatment-plan.ts";

/**
 * Passport proposal: the one patient-readable object behind "what is my dentist proposing, what does it cost, what is left and what happens next".
 *
 * Two parts, never mixed:
 *  - FROZEN at issue by a clinician (immutable, digest-pinned): the services the clinician selected, the explanation and inclusions the clinician wrote,
 *    the clinician's expected dates, and the price breakdown copied from an issued quotation. Nothing is invented: a service without an explanation is refused,
 *    a price comes only from the quotation, a date is shown only when a clinician set it or a visit is booked.
 *  - LIVE at read: stage progress, what has been billed, paid and is still owed, the instalment schedule (a schedule only, nothing is charged by it), the consent
 *    state and the next appointment. These are computed from the plan, invoices and appointments at the moment of reading, never copied into the proposal.
 * Accepting the proposal is not clinical consent: the acceptance of the plan (with its consent record) is its own act and is reported here, not performed here.
 */
export const PASSPORT_PROPOSAL_SCHEMA = "dental.passport-proposal.v1";
export const PROPOSAL_NOTICES = ["ACCEPTANCE_IS_NOT_CONSENT", "PRICE_FOR_THIS_PLAN_ONLY", "NOTHING_CHARGED_BY_THIS_PROPOSAL", "INSTALMENTS_ARE_A_SCHEDULE_ONLY"] as const;
const DAY = /^\d{4}-\d{2}-\d{2}$/;
const sha = (v: unknown) => createHash("sha256").update(canonicalJson(v)).digest("hex");

export interface ProposalItemNote { explanation: string; inclusions?: string[]; expectedOn?: string }
export interface ProposalService {
  itemId: string; code: string; nameEn: string; nameAr: string; phase: number; tooth?: number; surfaces?: string[]; sessionsPlanned: number;
  explanation: string; inclusions: string[]; clinicianExpectedOn: string | null;
  unitMinor: number; discountMinor: number; netMinor: number;
}
export interface IssuedProposal {
  schema: typeof PASSPORT_PROPOSAL_SCHEMA; proposalId: string; planId: string; planVersion: number; planDigest: string; quotationId: string; quotationDigest: string; quotationVersion: number;
  currency: string; totalMinor: number; validUntil: string; services: ProposalService[]; issuedBy: string; issuedAt: string; digest: string;
}
export interface QuotationForProposal { id: string; version: number; status: string; currency: string; lines: QuotationLine[]; totalMinor: number; digest: string; planDigest: string; validUntil: string }

export function issueProposal(plan: TreatmentPlan, q: QuotationForProposal, notes: Record<string, ProposalItemNote>, o: { proposalId: string; issuedBy: string; at: string }): IssuedProposal {
  if (!o.issuedBy?.trim()) throw new DomainError("PROPOSAL_CLINICIAN_REQUIRED", "a clinician must issue the proposal");
  if (!["PRESENTED", "ACCEPTED", "IN_PROGRESS"].includes(plan.clinical.state)) throw new DomainError("PROPOSAL_PLAN_STATE", `a ${plan.clinical.state} plan has no proposal to issue`);
  if (!["ISSUED", "ACCEPTED"].includes(q.status)) throw new DomainError("PROPOSAL_QUOTATION_CLOSED", `the quotation is ${q.status}`);
  if (q.planDigest !== quotedPlanDigest(plan)) throw new DomainError("QUOTE_STALE", "the plan changed after this quotation; issue a new one");
  const live = plan.items.filter((i) => i.status !== "CANCELLED");
  const quoted = new Map(q.lines.map((l) => [l.itemId, l]));
  for (const id of Object.keys(notes)) if (!quoted.has(id)) throw new DomainError("PROPOSAL_ITEM_UNKNOWN", `${id} is not a quoted item of this plan`);
  const missing = live.filter((i) => !notes[i.id]?.explanation?.trim()).map((i) => i.id);
  if (missing.length) throw new DomainError("PROPOSAL_EXPLANATION_MISSING", `no clinician explanation for ${missing.join(", ")}`);
  const services = live.map((i): ProposalService => {
    const line = quoted.get(i.id); if (!line) throw new DomainError("PROPOSAL_ITEM_UNKNOWN", `${i.id} is not priced by the quotation`);
    const n = notes[i.id] as ProposalItemNote; const p = procedure(i.procedureCode);
    const inclusions = (n.inclusions ?? []).map((s) => String(s).trim());
    if (inclusions.length > 10 || inclusions.some((s) => !s || s.length > 160)) throw new DomainError("PROPOSAL_INCLUSIONS_INVALID", `${i.id}: up to 10 inclusions of 1 to 160 characters`);
    if (n.expectedOn !== undefined && (!DAY.test(n.expectedOn) || Number.isNaN(Date.parse(`${n.expectedOn}T00:00:00Z`)))) throw new DomainError("PROPOSAL_DATE_INVALID", `${i.id}: expectedOn is YYYY-MM-DD`);
    if (n.explanation.length > 600) throw new DomainError("PROPOSAL_EXPLANATION_INVALID", `${i.id}: the explanation is at most 600 characters`);
    return { itemId: i.id, code: i.procedureCode, nameEn: p?.nameEn ?? i.procedureCode, nameAr: p?.nameAr ?? i.procedureCode, phase: i.phase, ...(i.tooth !== undefined ? { tooth: i.tooth } : {}), ...(i.surfaces ? { surfaces: [...i.surfaces] } : {}), sessionsPlanned: i.sessionsPlanned,
      explanation: n.explanation.trim(), inclusions, clinicianExpectedOn: n.expectedOn ?? null, unitMinor: line.unitMinor, discountMinor: line.discountMinor, netMinor: line.totalMinor };
  });
  const total = services.reduce((a, s) => a + s.netMinor, 0);
  if (total !== q.totalMinor) throw new DomainError("PROPOSAL_TOTAL_MISMATCH", "the proposal total differs from the quotation");
  const body = { schema: PASSPORT_PROPOSAL_SCHEMA, proposalId: o.proposalId, planId: plan.id, planVersion: plan.version, planDigest: q.planDigest, quotationId: q.id, quotationDigest: q.digest, quotationVersion: q.version, currency: q.currency, totalMinor: total, validUntil: q.validUntil, services, issuedBy: o.issuedBy, issuedAt: o.at } as const;
  return { ...body, schema: PASSPORT_PROPOSAL_SCHEMA, digest: sha(body) };
}

export type StageStatus = "NOT_STARTED" | "IN_PROGRESS" | "DONE";
export interface ScheduleView { depositMinor: number; depositPaid: boolean; rows: { dueDate: string; amountMinor: number; paidMinor: number; status: string }[]; nextDue: { dueDate: string; amountMinor: number } | null; overdueMinor: number }
export interface LiveInputs {
  plan: TreatmentPlan; invoices: readonly Invoice[]; schedule: ScheduleView | null; appointments: readonly Appointment[];
  /** Clinic-local day of `now` and a converter from an instant to the clinic-local day (the clinic keeps its own time zone). */
  today: string; now: string; dayOf: (iso: string) => string;
}
export interface PassportProposal {
  schema: typeof PASSPORT_PROPOSAL_SCHEMA; proposalId: string; planVersion: number; digest: string; issuedAt: string; issuedBy: string;
  state: string; stale: boolean;
  services: (Omit<ProposalService, "clinicianExpectedOn" | "unitMinor" | "discountMinor" | "netMinor"> & { status: string; sessionsDone: number; expectedOn: string | null; expectedSource: "CLINICIAN" | "BOOKED_VISIT" | null })[];
  stages: { phase: number; itemIds: string[]; status: StageStatus; sessionsPlanned: number; sessionsDone: number; expectedOn: string | null; subtotalMinor: number }[];
  price: { currency: string; lines: { itemId: string; unitMinor: number; discountMinor: number; netMinor: number }[]; totalMinor: number; quotationDigest: string; validUntil: string; expired: boolean };
  remaining: { currency: string; quotedMinor: number; billedMinor: number; paidMinor: number; owedOnInvoicesMinor: number; notYetBilledMinor: number; doneServices: number; openServices: number };
  instalments: { model: "SCHEDULE_ONLY"; depositMinor: number; depositPaid: boolean; rows: ScheduleView["rows"]; nextDue: ScheduleView["nextDue"]; overdueMinor: number } | null;
  consent: { planAcceptance: { state: "AWAITING_PATIENT" | "ACCEPTED" | "CLOSED"; by: string | null; at: string | null; coversThisProposal: boolean }; itemConsents: { itemId: string; required: boolean; recorded: boolean }[] };
  nextAppointment: { id: string; start: string; end: string; state: string; linkedToPlan: boolean } | null;
  notices: readonly string[];
}

/** The patient's view: the frozen proposal plus live facts, through an explicit allow-list (no internal notes, no keys, no staff identity beyond who issued it). */
export function proposalView(issued: IssuedProposal, l: LiveInputs): PassportProposal {
  const plan = l.plan; const items = new Map(plan.items.map((i) => [i.id, i]));
  const live = [...l.appointments].filter((a) => ["BOOKED", "CONFIRMED"].includes(a.state.state) && Date.parse(a.start) >= Date.parse(l.now)).sort((a, b) => Date.parse(a.start) - Date.parse(b.start));
  const bookedFor = (itemId: string) => live.find((a) => a.itemIds.includes(itemId));
  const services = issued.services.map((s) => {
    const it = items.get(s.itemId); const booked = bookedFor(s.itemId); const done = it?.status === "DONE";
    const expectedOn = s.clinicianExpectedOn ?? (booked && !done ? l.dayOf(booked.start) : null);
    const { clinicianExpectedOn: _c, unitMinor: _u, discountMinor: _d, netMinor: _n, ...rest } = s; void _c; void _u; void _d; void _n;
    return { ...rest, status: it?.status ?? "CANCELLED", sessionsDone: it?.sessionsDone ?? 0, expectedOn: done ? null : expectedOn, expectedSource: done ? null : s.clinicianExpectedOn ? "CLINICIAN" as const : booked ? "BOOKED_VISIT" as const : null };
  });
  const phases = [...new Set(issued.services.map((s) => s.phase))].sort((a, b) => a - b);
  const stages = phases.map((phase) => {
    const ss = services.filter((s) => s.phase === phase); const live_ = ss.filter((s) => s.status !== "CANCELLED");
    const sp = live_.reduce((a, s) => a + s.sessionsPlanned, 0), sd = live_.reduce((a, s) => a + s.sessionsDone, 0);
    const done = live_.length > 0 && live_.every((s) => s.status === "DONE" || s.status === "DEFERRED"); const started = live_.some((s) => s.sessionsDone > 0 || s.status === "DONE");
    const dates = ss.map((s) => s.expectedOn).filter((d): d is string => !!d).sort();
    return { phase, itemIds: ss.map((s) => s.itemId), status: (done ? "DONE" : started ? "IN_PROGRESS" : "NOT_STARTED") as StageStatus, sessionsPlanned: sp, sessionsDone: sd, expectedOn: dates[0] ?? null,
      subtotalMinor: issued.services.filter((s) => s.phase === phase).reduce((a, s) => a + s.netMinor, 0) };
  });
  const open = l.invoices.filter((v) => !["DRAFT", "VOID"].includes(invoiceState(v)));
  const billed = open.reduce((a, v) => a + invoiceTotal(v), 0), paid = open.reduce((a, v) => a + paidNet(v), 0), owed = Math.max(0, open.reduce((a, v) => a + balance(v), 0));
  const accepted = !!plan.acceptance && plan.acceptedDigest !== null;
  const closed = ["DECLINED", "SUPERSEDED", "CANCELLED"].includes(plan.clinical.state);
  const covers = accepted && quotedPlanDigest(plan) === issued.planDigest;
  const next = live.find((a) => a.planId === plan.id) ?? live[0];
  return {
    schema: PASSPORT_PROPOSAL_SCHEMA, proposalId: issued.proposalId, planVersion: issued.planVersion, digest: issued.digest, issuedAt: issued.issuedAt, issuedBy: issued.issuedBy,
    state: plan.clinical.state, stale: quotedPlanDigest(plan) !== issued.planDigest || closed,
    services, stages,
    price: { currency: issued.currency, lines: issued.services.map((s) => ({ itemId: s.itemId, unitMinor: s.unitMinor, discountMinor: s.discountMinor, netMinor: s.netMinor })), totalMinor: issued.totalMinor, quotationDigest: issued.quotationDigest, validUntil: issued.validUntil, expired: issued.validUntil < l.today },
    remaining: { currency: issued.currency, quotedMinor: issued.totalMinor, billedMinor: billed, paidMinor: paid, owedOnInvoicesMinor: owed, notYetBilledMinor: Math.max(0, issued.totalMinor - billed), doneServices: services.filter((s) => s.status === "DONE").length, openServices: services.filter((s) => s.status === "PLANNED" || s.status === "IN_PROGRESS").length },
    instalments: l.schedule ? { model: "SCHEDULE_ONLY", depositMinor: l.schedule.depositMinor, depositPaid: l.schedule.depositPaid, rows: l.schedule.rows, nextDue: l.schedule.nextDue, overdueMinor: l.schedule.overdueMinor } : null,
    consent: { planAcceptance: { state: closed ? "CLOSED" : accepted ? "ACCEPTED" : "AWAITING_PATIENT", by: plan.acceptance?.by ?? null, at: plan.acceptance?.at ?? null, coversThisProposal: covers },
      itemConsents: issued.services.map((s) => ({ itemId: s.itemId, required: !!procedure(s.code)?.requiresConsent, recorded: !!items.get(s.itemId)?.consentRef })).filter((c) => c.required) },
    nextAppointment: next ? { id: next.id, start: next.start, end: next.end, state: next.state.state, linkedToPlan: next.planId === plan.id } : null,
    notices: PROPOSAL_NOTICES,
  };
}
