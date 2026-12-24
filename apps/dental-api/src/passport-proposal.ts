import { issueProposal, paidNet, proposalView, writtenOff } from "@kiorly/dental-domain";
import type { Appointment, Invoice, IssuedProposal, PassportProposal, QuotationLine, ScheduleView, TreatmentPlan } from "@kiorly/dental-domain";
import { DomainError, instalmentStatus } from "@kiorly/vertical-framework";
import { arr, dateOnly, ident, notFound, obj, str, row, clinicDay } from "./core.ts";
import type { Ctx, Op, Rec } from "./core.ts";
import { localDate } from "./clinic-time.ts";
import { linkedPatientRef } from "./service.ts";
import { vr } from "./vrecords.ts";

/**
 * Passport proposal (G01 dental): a clinician issues what they propose (services they selected, their explanation and inclusions, their expected dates, the price
 * from an issued quotation); the patient reads it, with the live facts (what is done, billed, paid and left; the instalment schedule; consent; the next visit),
 * through the linked Kiorly account. Stored in the generic tenant-scoped record store (no schema change). Issuing changes nothing clinical and charges nothing.
 */
export const PROPOSAL_FLAG = "dental.treatment_presentation";
const KIND = "passport_proposal";

export function passportProposalApi(op: Op) {
  async function live(x: Ctx, issued: IssuedProposal, planRow: Rec): Promise<PassportProposal> {
    const plan = planRow.plan as TreatmentPlan; const tz = (await x.cfg()).timezone; const today = await clinicDay(x);
    const invoices = (await x.c.query("select id, invoice from invoices where org_id=$1 and patient_ref=$2 and plan_id=$3 order by created_at", [x.orgId, plan.patientRef, plan.id])).rows as Rec[];
    const schedules: ScheduleView[] = [];
    for (const r of invoices) {
      const inv = r.invoice as Invoice; if (inv.status !== "ISSUED") continue;
      const sched = await vr.find(x.c, x.orgId, "instalment_plan", r.id as string); if (!sched) continue;
      const st = instalmentStatus(sched.data, paidNet(inv) + writtenOff(inv), today);
      schedules.push({ depositMinor: (sched.data.depositMinor as number | undefined) ?? 0, depositPaid: st.depositPaid, overdueMinor: st.overdueMinor, nextDue: (() => { const n = st.rows.find((q) => q.status !== "PAID"); return n ? { dueDate: n.dueDate, amountMinor: n.amountMinor - n.paidMinor } : null; })(), rows: st.rows.map((q) => ({ dueDate: q.dueDate, amountMinor: q.amountMinor, paidMinor: q.paidMinor, status: q.status })) });
    }
    const schedule: ScheduleView | null = schedules.length === 0 ? null : {
      depositMinor: schedules.reduce((a, s) => a + s.depositMinor, 0), depositPaid: schedules.every((s) => s.depositPaid), overdueMinor: schedules.reduce((a, s) => a + s.overdueMinor, 0),
      rows: schedules.flatMap((s) => s.rows).sort((a, b) => a.dueDate.localeCompare(b.dueDate)), nextDue: schedules.map((s) => s.nextDue).filter((n): n is { dueDate: string; amountMinor: number } => !!n).sort((a, b) => a.dueDate.localeCompare(b.dueDate))[0] ?? null,
    };
    const appointments = (await x.c.query("select appointment from appointments where org_id=$1 and patient_ref=$2 and state in ('BOOKED','CONFIRMED') and starts_at >= $3 order by starts_at limit 20", [x.orgId, plan.patientRef, x.now])).rows.map((r) => r.appointment as Appointment);
    return proposalView(issued, { plan, invoices: invoices.map((r) => r.invoice as Invoice), schedule, appointments, today, now: x.now, dayOf: (iso) => localDate(iso, tz) });
  }
  const latestFor = async (x: Ctx, patientRef: string, planId: string): Promise<Rec | undefined> =>
    (await vr.list(x.c, x.orgId, KIND, { patientRef, state: "ISSUED" })).filter((r) => (r.data as IssuedProposal).planId === planId).pop();

  /** A clinician issues the proposal for a presented or accepted plan from one open quotation. A new proposal supersedes the open one of the same plan. */
  const issue = op({ name: "passport-proposal-issue", perm: ["dental.sign"], write: true, flag: PROPOSAL_FLAG, entity: "plan" }, async (x, i: Rec) => {
    const planId = ident(i.planId, "planId"); const proposalId = ident(i.proposalId, "proposalId"); const pr = await row(x.c, "plans", x.orgId, planId, true); const plan = pr.plan as TreatmentPlan;
    const q = (await x.c.query("select * from quotations where org_id=$1 and id=$2 and plan_id=$3", [x.orgId, ident(i.quotationId, "quotationId"), planId])).rows[0] as Rec | undefined; if (!q) throw notFound("quotation");
    const today = await clinicDay(x); if (dateOnly(q.valid_until as Date) < today) throw new DomainError("QUOTE_EXPIRED", "the quotation has expired; issue a new one");
    const raw = obj(i.items, "items"); const notes: Record<string, { explanation: string; inclusions?: string[]; expectedOn?: string }> = {};
    for (const [id, v] of Object.entries(raw)) { const n = obj(v, `items.${id}`); notes[id] = { explanation: str(n.explanation, `items.${id}.explanation`, 600), ...(n.inclusions !== undefined ? { inclusions: arr<string>(n.inclusions, `items.${id}.inclusions`) } : {}), ...(n.expectedOn !== undefined ? { expectedOn: str(n.expectedOn, `items.${id}.expectedOn`, 10) } : {}) }; }
    const issued = issueProposal(plan, { id: q.id, version: q.version, status: q.status, currency: q.currency, lines: q.lines as QuotationLine[], totalMinor: Number(q.total_minor), digest: q.digest, planDigest: q.plan_digest, validUntil: dateOnly(q.valid_until as Date) }, notes, { proposalId, issuedBy: x.p.userId, at: x.now });
    for (const old of (await vr.list(x.c, x.orgId, KIND, { patientRef: plan.patientRef, state: "ISSUED" })).filter((r) => (r.data as IssuedProposal).planId === planId)) await vr.update(x, KIND, old.id, old.data, { state: "SUPERSEDED" });
    const rec = await vr.put(x, KIND, proposalId, issued, { patientRef: plan.patientRef, state: "ISSUED" });
    return { id: rec.id, rev: rec.rv, state: rec.state, proposal: issued };
  });

  /** The clinician takes the proposal back: the patient no longer sees it. The record stays. */
  const withdraw = op({ name: "passport-proposal-withdraw", perm: ["dental.sign"], write: true, flag: PROPOSAL_FLAG, entity: "plan" }, async (x, i: Rec) => {
    const r = await vr.get(x.c, x.orgId, KIND, ident(i.proposalId, "proposalId"), true);
    if (r.state !== "ISSUED") throw new DomainError("INVALID_TRANSITION", `the proposal is ${r.state}`);
    const u = await vr.update(x, KIND, r.id, r.data, { state: "WITHDRAWN", expectedRev: i.expectedRev });
    return { id: u.id, rev: u.rv, state: u.state };
  });

  /** What staff see: the same projection the patient gets. */
  const staffView = op({ name: "passport-proposal-view", perm: ["dental.view"] }, async (x, i: { planId: string }) => {
    const pr = await row(x.c, "plans", x.orgId, ident(i.planId, "planId")); const rec = await latestFor(x, (pr.plan as TreatmentPlan).patientRef, i.planId);
    if (!rec) throw notFound("passport proposal for this plan");
    return { proposal: await live(x, rec.data as IssuedProposal, pr) };
  });

  /** The patient's own proposals through the linked Kiorly account (flag dental.patient_app, a live link): one per plan, newest first, never a withdrawn one. */
  const patientView = op({ name: "passport-proposal-patient", perm: ["dental.patient_service"], audit: true, entity: "patient-link" }, async (x, i: Rec) => {
    const ref = await linkedPatientRef(x, i);
    const out: PassportProposal[] = [];
    for (const r of (await x.c.query("select * from plans where org_id=$1 and patient_ref=$2 and clinical_state in ('PRESENTED','ACCEPTED','IN_PROGRESS','COMPLETED') order by created_at desc limit 5", [x.orgId, ref])).rows as Rec[]) {
      const rec = await latestFor(x, ref, r.id); if (rec) out.push(await live(x, rec.data as IssuedProposal, r));
    }
    return { id: `proposals:${ref}`, proposals: out };
  });
  return { proposalIssue: issue, proposalWithdraw: withdraw, proposalStaffView: staffView, proposalPatientView: patientView };
}
