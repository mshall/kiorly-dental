import { DomainError } from "@kiorly/vertical-framework";
import { patientPlanView, openRecall, lockedLines, invoiceTotal, paidNet, balance, invoiceState } from "@kiorly/dental-domain";
import type { Invoice, PriceList, QuotationLine, TreatmentPlan, Appointment } from "@kiorly/dental-domain";
import { dateOnly, GateError, clinicDay, ident, str } from "./core.ts";
import type { Ctx, Op, Rec } from "./core.ts";

/**
 * Patient app backend (called by the Kiorly platform with its service token on behalf of a patient who linked their account with a one-time code).
 * The platform proves who the patient is; this side proves the link exists, is not revoked, and returns only what a patient may see.
 * Gated by dental.patient_app (needs counsel sign-off on sharing records with the app).
 */
/** Words the patient app shows next to the account figures (Arabic and English); the figures themselves come from the invoices. */
export const PATIENT_ACCOUNT_LABELS = {
  en: { total: "Total", paid: "Paid", remaining: "Remaining balance" },
  ar: { total: "الإجمالي", paid: "المدفوع", remaining: "الرصيد المتبقي" },
} as const;

/** The platform proves who the patient is; this proves the account is linked to that record, the link is not revoked and the patient app is on for the practice. */
export async function linkedPatientRef(x: Ctx, i: Rec): Promise<string> {
  if (!x.flags.has("dental.patient_app")) throw new GateError("FEATURE_DISABLED", "dental.patient_app is off for this organisation", { key: "dental.patient_app", scope: "org" });
  const ref = ident(i.patientRef, "patientRef"), user = ident(i.kiorlyUserRef, "kiorlyUserRef");
  if (!(await x.c.query("select 1 from patient_links where org_id=$1 and kiorly_user_ref=$2 and patient_ref=$3 and revoked_at is null", [x.orgId, user, ref])).rowCount) throw new DomainError("NOT_LINKED", "this account is not linked to that patient record");
  return ref;
}

export function serviceApi(op: Op) {
  const PERM = ["dental.patient_service"];
  const link = linkedPatientRef;
  const home = op({ name: "patient-home", perm: PERM, audit: true, entity: "patient-link" }, async (x, i: Rec) => {
    const ref = await link(x, i);
    const fee = (await x.c.query("select value from config where org_id=$1 and key='price_list' order by version desc limit 1", [x.orgId])).rows[0]?.value as PriceList | undefined;
    const prices: PriceList = fee ?? { currency: (await x.cfg()).currency, pricesMinor: {} };
    const plans: ReturnType<typeof patientPlanView>[] = [];
    for (const r of (await x.c.query("select plan from plans where org_id=$1 and patient_ref=$2 and clinical_state in ('PRESENTED','ACCEPTED','IN_PROGRESS','COMPLETED') order by created_at desc limit 5", [x.orgId, ref])).rows) {
      const plan = r.plan as TreatmentPlan;
      // K1: an item that is already invoiced or paid shows the amount it was quoted and billed at, not today's price list
      const prev = (await x.c.query("select lines from quotations where org_id=$1 and plan_id=$2 order by version desc limit 1", [x.orgId, plan.id])).rows[0]?.lines as QuotationLine[] | undefined;
      const view = patientPlanView(plan, prices, Object.fromEntries(Object.values(lockedLines(plan, prev)).map((l) => [l.itemId, l.totalMinor])));
      // K1-DE-02: what the patient owes on this plan, summed from the plan's issued invoices with the same functions the invoice uses (drafts and voided invoices do not count)
      const invs = (await x.c.query("select invoice from invoices where org_id=$1 and patient_ref=$2 and plan_id=$3 order by created_at", [x.orgId, ref, plan.id])).rows.map((q) => q.invoice as Invoice).filter((v) => !["DRAFT", "VOID"].includes(invoiceState(v)));
      const account = invs.length ? { currency: invs[0]!.currency, totalMinor: invs.reduce((a, v) => a + invoiceTotal(v), 0), paidMinor: invs.reduce((a, v) => a + paidNet(v), 0), remainingMinor: Math.max(0, invs.reduce((a, v) => a + balance(v), 0)), labels: PATIENT_ACCOUNT_LABELS } : null;
      plans.push({ ...view, account } as never);
    }
    const appts = (await x.c.query("select appointment from appointments where org_id=$1 and patient_ref=$2 and state in ('BOOKED','CONFIRMED') and starts_at >= $3 order by starts_at limit 5", [x.orgId, ref, x.now])).rows.map((r) => { const a = r.appointment as Appointment; return { id: a.id, start: a.start, end: a.end, state: a.state.state, reason: a.reason }; });
    const recalls = (await x.c.query("select id, kind, due_on from recalls where org_id=$1 and patient_ref=$2 and state in ('DUE','CONTACTED') order by due_on limit 3", [x.orgId, ref])).rows.map((r) => ({ id: r.id, kind: r.kind, dueOn: dateOnly(r.due_on as Date) }));
    return { id: `home:${ref}`, clinic: { id: x.org.id, name: x.org.name }, plans, appointments: appts, recalls };
  });
  /** A patient asks for a visit: the front desk sees it in the recall list and books. Nothing is booked by the app itself. */
  const request = op({ name: "patient-request-appointment", perm: PERM, write: true, entity: "recall" }, async (x, i: Rec) => {
    const ref = await link(x, i); const id = `req:${ref}:${x.key}`.slice(0, 80);
    if ((await x.c.query("select 1 from recalls where org_id=$1 and patient_ref=$2 and kind='PATIENT_REQUEST' and state in ('DUE','CONTACTED')", [x.orgId, ref])).rowCount) return { id, duplicate: true };
    const r = openRecall({ id, patientRef: ref, kind: "PATIENT_REQUEST", dueOn: await clinicDay(x), note: i.note ? str(i.note, "note", 200) : "Requested in the patient app" });
    await x.c.query("insert into recalls(org_id,id,patient_ref,kind,due_on,state,recall) values($1,$2,$3,$4,$5,$6,$7)", [x.orgId, id, ref, r.kind, r.dueOn, r.state.state, JSON.stringify(r)]);
    return { id, duplicate: false };
  });
  return { patientHome: home, patientRequest: request };
}
