import type { PriceList, TreatmentPlan } from "@kiorly/dental-domain";
import { dateOnly } from "./core.ts";
import { localDate } from "./clinic-time.ts";
import type { Ctx, Op } from "./core.ts";

/**
 * Treatment plans for the dashboard, as of now: counts by clinical state, the value of accepted plans and the plans waiting for a decision.
 * A plan's value is its open or accepted quotation, else the price list (an estimate). Accepted value is not invoiced, not paid and not consent.
 * Money is returned only to people who may see it; a plan with a missing price or another currency is counted as unknown, never as zero.
 */
export function planPipelineApi(op: Op) {
  const planPipeline = op({ name: "plan-pipeline", perm: ["dental.view"] }, async (x) => {
    const money = x.p.permissions.some((p) => p === "dental.billing.view" || p === "dental.admin" || p === "dental.plan");
    const rows = (await x.c.query("select p.id, p.patient_ref, p.clinical_state, p.plan, p.created_at, pt.profile->>'fullName' name, (pt.profile->>'messagingOptIn')::boolean opt, q.currency qcur, q.total_minor qtotal, q.valid_until, q.status qstatus, m.state msg_state, m.scheduled_for msg_at from plans p left join patients pt on pt.org_id=p.org_id and pt.patient_ref=p.patient_ref left join quotations q on q.org_id=p.org_id and q.plan_id=p.id and q.status in ('ISSUED','ACCEPTED') left join lateral (select state, scheduled_for from reminders r where r.org_id=p.org_id and r.id like 'rem:plan:'||p.id||':%' order by scheduled_for desc limit 1) m on true where p.org_id=$1 order by p.created_at", [x.orgId])).rows;
    const pl = (await x.c.query("select value from config where org_id=$1 and key='price_list' order by version desc limit 1", [x.orgId])).rows[0]?.value as PriceList | undefined;
    const cfg = await x.cfg(); const currency = pl?.currency ?? cfg.currency; const today = localDate(x.now, cfg.timezone);
    const valueOf = (r: Record<string, any>): { minor: number | null; estimated: boolean } => {
      // an accepted plan is worth what was accepted, never a revision the patient has not answered; an open offer counts only while it is valid
      const accepted = r.clinical_state === "ACCEPTED" || r.clinical_state === "IN_PROGRESS";
      const counts_ = r.qstatus === "ACCEPTED" || (!accepted && r.qstatus === "ISSUED" && dateOnly(r.valid_until as Date) >= today);
      if (counts_ && r.qtotal !== null && r.qtotal !== undefined && r.qcur === currency) return { minor: Number(r.qtotal), estimated: false };
      if (counts_ && r.qcur && r.qcur !== currency) return { minor: null, estimated: false };
      const items = (r.plan as TreatmentPlan).items.filter((i) => i.status !== "CANCELLED"); const prices = items.map((i) => pl?.pricesMinor[i.procedureCode]);
      return items.length && prices.every((p) => typeof p === "number") ? { minor: prices.reduce<number>((a, p) => a + p!, 0), estimated: true } : { minor: null, estimated: true };
    };
    const counts: Record<string, number> = {}; for (const r of rows) counts[r.clinical_state] = (counts[r.clinical_state] ?? 0) + 1;
    const accepted = rows.filter((r) => r.clinical_state === "ACCEPTED" || r.clinical_state === "IN_PROGRESS").map(valueOf);
    const waiting = rows.filter((r) => r.clinical_state === "PRESENTED");
    return {
      asOf: x.now, counts, total: rows.length,
      accepted: money ? { currency, totalMinor: accepted.reduce((a, v) => a + (v.minor ?? 0), 0), plans: accepted.length, estimated: accepted.filter((v) => v.estimated && v.minor !== null).length, unknown: accepted.filter((v) => v.minor === null).length } : null,
      waiting: waiting.slice(0, 20).map((r) => { const v = valueOf(r); return { planId: r.id as string, patientRef: r.patient_ref as string, patientName: (r.name ?? r.patient_ref) as string, createdOn: localDate((r.created_at as Date).toISOString(), cfg.timezone), items: (r.plan as TreatmentPlan).items.length, optedIn: r.opt === true,
        ...(money ? { valueMinor: v.minor, estimated: v.estimated, currency } : {}), lastFollowUp: r.msg_state ? { state: r.msg_state as string, at: (r.msg_at as Date).toISOString() } : null }; }),
      waitingTotal: waiting.length,
    };
  });
  return { planPipeline };
}
