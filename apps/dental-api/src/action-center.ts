import { businessMetrics } from "@kiorex/engines";
import { balance, unscheduled } from "@kiorly/dental-domain";
import type { Appointment, Invoice, TreatmentPlan } from "@kiorly/dental-domain";
import { DomainError } from "@kiorly/vertical-framework";
import { checkRev, dateOnly, ident, notFound, oneOf, str } from "./core.ts";
import type { Ctx, Op, Rec } from "./core.ts";
import { addDays, localDate } from "./clinic-time.ts";

/**
 * Business action center: problems found in the practice's own records, with a closed loop. Nothing is ever executed automatically. A person assigns and works an
 * action; "completed" is only a claim until the next scan sees the problem gone (VERIFIED). If it is still there the action reopens. A problem that disappears
 * before anyone touched it is closed as cleared. The lifecycle is the shared engines one.
 */
type Status = Parameters<typeof businessMetrics.canTransitionAction>[0];
interface Detected { id: string; rule: string; category: "financial" | "operational" | "inventory" | "customer" | "quality_safety"; severity: "P0" | "P1" | "P2"; subjectType: string; subjectId: string; patientRef?: string | null; evidence: Rec; impactMinor?: number; currency?: string }
const FINANCIAL = new Set(["financial"]);
const DEFAULTS = { arOverdueDays: 30, unscheduledDays: 14, expiryWindowDays: 30, quoteWindowDays: 7 };

async function detect(x: Ctx): Promise<Detected[]> {
  const cfg = await x.cfg(); const today = localDate(x.now, cfg.timezone); const limits = { ...DEFAULTS, ...cfg.detection }; const out: Detected[] = [];
  const add = (d: Omit<Detected, "id">) => out.push({ ...d, id: `${d.rule}:${d.subjectId}`.slice(0, 120) });
  for (const r of (await x.c.query("select id, patient_ref, kind, due_on from recalls where org_id=$1 and state in ('DUE','CONTACTED') and due_on < $2::date", [x.orgId, today])).rows)
    add({ rule: "RECALL_OVERDUE", category: "customer", severity: "P2", subjectType: "recall", subjectId: r.id, patientRef: r.patient_ref, evidence: { dueOn: dateOnly(r.due_on as Date), kind: r.kind } });
  const plans = (await x.c.query("select plan from plans where org_id=$1 and clinical_state in ('ACCEPTED','IN_PROGRESS')", [x.orgId])).rows.map((r) => r.plan as TreatmentPlan);
  const sched = new Set<string>();
  for (const r of (await x.c.query("select appointment from appointments where org_id=$1 and state in ('BOOKED','CONFIRMED','CHECKED_IN','IN_CHAIR') and starts_at >= $2", [x.orgId, x.now])).rows) { const a = r.appointment as Appointment; for (const it of a.itemIds ?? []) sched.add(`${a.planId}:${it}`); }
  for (const u of unscheduled(plans, sched, x.now)) if ((u.daysWaiting ?? 0) >= limits.unscheduledDays)
    add({ rule: "TREATMENT_UNSCHEDULED", category: "operational", severity: "P2", subjectType: "plan-item", subjectId: `${u.planId}:${u.itemId}`, patientRef: u.patientRef, evidence: { daysWaiting: u.daysWaiting, procedureCode: u.procedureCode } });
  for (const r of (await x.c.query("select id, number, patient_ref, invoice from invoices where org_id=$1 and status='ISSUED'", [x.orgId])).rows) {
    const inv = r.invoice as Invoice; const due = balance(inv); const age = Math.round((Date.parse(today) - Date.parse(localDate(inv.issuedAt ?? x.now, cfg.timezone))) / 86_400_000);
    if (due > 0 && age > limits.arOverdueDays) add({ rule: "INVOICE_OVERDUE", category: "financial", severity: "P1", subjectType: "invoice", subjectId: r.id, patientRef: r.patient_ref, evidence: { number: r.number, ageDays: age }, impactMinor: due, currency: inv.currency });
  }
  for (const r of (await x.c.query("select id, patient_ref, state, work_order from work_orders where org_id=$1 and state not in ('RECEIVED','FITTED','COMPLETED','CANCELLED')", [x.orgId])).rows) {
    const dueAt = (r.work_order as { dueAt?: string }).dueAt;
    if (dueAt && dueAt < x.now) add({ rule: "LAB_CASE_OVERDUE", category: "operational", severity: "P1", subjectType: "work-order", subjectId: r.id, patientRef: r.patient_ref, evidence: { dueAt, state: r.state } });
  }
  for (const r of (await x.c.query("select id, decision, recalled from sterilizer_cycles where org_id=$1 and (recalled or decision='QUARANTINED')", [x.orgId])).rows)
    add({ rule: r.recalled ? "STERILIZATION_RECALLED" : "STERILIZATION_QUARANTINE", category: "quality_safety", severity: r.recalled ? "P0" : "P1", subjectType: "sterilizer-cycle", subjectId: r.id, evidence: { decision: r.decision } });
  for (const r of (await x.c.query("select l.id, l.name, l.lot, l.expiry, l.status, l.qty_received, coalesce((select sum(qty) from material_usages u where u.org_id=l.org_id and u.lot_id=l.id),0)::int used from material_lots l where l.org_id=$1", [x.orgId])).rows) {
    const left = r.qty_received - r.used;
    if (r.status === "ACTIVE" && left > 0 && r.expiry && dateOnly(r.expiry as Date) <= addDays(today, limits.expiryWindowDays)) add({ rule: "MATERIAL_EXPIRING", category: "inventory", severity: "P1", subjectType: "material-lot", subjectId: r.id, evidence: { name: r.name, lot: r.lot, expiry: dateOnly(r.expiry as Date), remaining: left } });
  }
  for (const r of (await x.c.query("select distinct u.lot_id, u.patient_ref, l.name, l.lot from material_usages u join material_lots l on l.org_id=u.org_id and l.id=u.lot_id where u.org_id=$1 and l.status='RECALLED'", [x.orgId])).rows)
    add({ rule: "RECALLED_MATERIAL_PATIENT", category: "quality_safety", severity: "P0", subjectType: "material-patient", subjectId: `${r.lot_id}:${r.patient_ref}`, patientRef: r.patient_ref, evidence: { name: r.name, lot: r.lot, lotId: r.lot_id, note: "Contact the patient for a clinical review; completing this records that you did." } });
  for (const r of (await x.c.query("select id, patient_ref, valid_until, total_minor, currency from quotations where org_id=$1 and status='ISSUED' and valid_until <= $2::date", [x.orgId, addDays(today, limits.quoteWindowDays)])).rows)
    add({ rule: "QUOTATION_EXPIRING", category: "financial", severity: "P2", subjectType: "quotation", subjectId: r.id, patientRef: r.patient_ref, evidence: { validUntil: dateOnly(r.valid_until as Date) }, impactMinor: Number(r.total_minor), currency: r.currency });
  return out;
}

/** A patient recall is a clinical duty: a recorded "completed" stays verified (the lot stays recalled forever, so the scan cannot prove absence). */
const VERIFY_BY_RECORD = new Set(["RECALLED_MATERIAL_PATIENT", "STERILIZATION_RECALLED"]);

export function actionCenterApi(op: Op) {
  const canMoney = (x: Ctx) => x.p.permissions.includes("dental.billing.view") || x.p.permissions.includes("dental.billing.manage") || x.p.permissions.includes("dental.admin");
  const view = (r: Rec) => ({ id: r.id, rev: r.rv, rule: r.rule, category: r.category, severity: r.severity, subjectType: r.subject_type, subjectId: r.subject_id, patientRef: r.patient_ref, status: r.status, assignedTo: r.assigned_to, evidence: r.evidence,
    impactMinor: r.impact_minor === null ? null : Number(r.impact_minor), currency: r.currency, firstDetectedAt: (r.first_detected_at as Date).toISOString(), lastDetectedAt: (r.last_detected_at as Date).toISOString() });

  const setStatus = async (x: Ctx, r: Rec, to: Status, actor: string, note: string | null, extra: { assignedTo?: string | null; byUser?: boolean } = {}) => {
    businessMetrics.transitionAction(r.status as Status, to);
    await x.c.query("update action_items set status=$3, updated_at=$4, rv=rv+1, assigned_to=coalesce($5,assigned_to), dismissed_by_user=$6 where org_id=$1 and id=$2", [x.orgId, r.id, to, x.now, extra.assignedTo ?? null, extra.byUser ?? false]);
    await x.c.query("insert into action_events(org_id,action_id,from_status,to_status,actor,note,at) values($1,$2,$3,$4,$5,$6,$7)", [x.orgId, r.id, r.status, to, actor, note, x.now]);
    r.status = to; r.rv += 1;
  };

  /** What the records show about an overdue invoice that is no longer overdue: collected since the problem was first seen, or voided. */
  async function invoiceOutcome(x: Ctx, r: Rec): Promise<{ voided: boolean; note: string }> {
    const inv = (await x.c.query("select status, invoice from invoices where org_id=$1 and id=$2", [x.orgId, r.subject_id])).rows[0] as { status: string; invoice: Invoice } | undefined;
    if (!inv || inv.status !== "ISSUED") return { voided: true, note: "the invoice was voided: nothing was recovered" };
    const since = (r.first_detected_at as Date).toISOString();
    const collected = inv.invoice.receipts.filter((p) => p.at >= since).reduce((a, p) => a + (p.kind === "PAYMENT" ? p.amountMinor : -p.amountMinor), 0);
    return { voided: false, note: `collected ${collected} ${inv.invoice.currency} minor units since detection (from receipts)` };
  }
  const scan = op({ name: "action-scan", perm: ["dental.admin", "dental.front_desk", "dental.billing.manage"], write: true, entity: "action" }, async (x) => {
    await x.c.query("select pg_advisory_xact_lock(hashtext($1))", [`actions:${x.orgId}`]); // one scan at a time, so no action is inserted twice or transitioned twice
    const found = await detect(x); const have = new Map<string, Rec>((await x.c.query("select * from action_items where org_id=$1", [x.orgId])).rows.map((r) => [r.id as string, r as Rec]));
    const counts = { detected: 0, reopened: 0, verified: 0, cleared: 0 };
    for (const d of found) {
      const r = have.get(d.id);
      if (!r) {
        await x.c.query("insert into action_items(org_id,id,rule,category,severity,subject_type,subject_id,patient_ref,status,evidence,impact_minor,currency,first_detected_at,last_detected_at,updated_at) values($1,$2,$3,$4,$5,$6,$7,$8,'DETECTED',$9,$10,$11,$12,$12,$12)",
          [x.orgId, d.id, d.rule, d.category, d.severity, d.subjectType, d.subjectId, d.patientRef ?? null, JSON.stringify(d.evidence), d.impactMinor ?? null, d.currency ?? null, x.now]);
        await x.c.query("insert into action_events(org_id,action_id,from_status,to_status,actor,at) values($1,$2,null,'DETECTED','system',$3)", [x.orgId, d.id, x.now]);
        counts.detected++; continue;
      }
      // a person's dismissal stands until there is materially more at stake than when it was last seen
      const worse = r.status === "DISMISSED" && r.dismissed_by_user && d.impactMinor !== undefined && r.impact_minor !== null && d.impactMinor > Number(r.impact_minor);
      await x.c.query("update action_items set evidence=$3, impact_minor=$4, last_detected_at=$5 where org_id=$1 and id=$2", [x.orgId, d.id, JSON.stringify(d.evidence), d.impactMinor ?? null, x.now]);
      if (worse) { await setStatus(x, r, "REOPENED", "system", `the amount grew since it was dismissed`); counts.reopened++; continue; }
      const gone = r.status === "DISMISSED" && !r.dismissed_by_user; // cleared by the system, and now back
      const claimedDone = (r.status === "COMPLETED" || r.status === "VERIFIED") && !VERIFY_BY_RECORD.has(d.rule);
      if (gone || claimedDone) { await setStatus(x, r, "REOPENED", "system", "still present"); counts.reopened++; }
    }
    const live = new Set(found.map((d) => d.id));
    for (const r of have.values()) {
      if (live.has(r.id)) { if (r.status === "COMPLETED" && VERIFY_BY_RECORD.has(r.rule)) { await setStatus(x, r, "VERIFIED", "system", "recorded as handled"); counts.verified++; } continue; }
      // an invoice that was voided is not money recovered: it is closed as cleared, never verified
      const outcome = r.rule === "INVOICE_OVERDUE" ? await invoiceOutcome(x, r) : { voided: false, note: "the problem is gone" };
      if (outcome.voided && !["VERIFIED", "DISMISSED"].includes(r.status)) {
        if (r.status === "COMPLETED") await setStatus(x, r, "REOPENED", "system", outcome.note);
        if (r.status === "IN_PROGRESS") { await setStatus(x, r, "COMPLETED", "system", outcome.note); await setStatus(x, r, "REOPENED", "system", outcome.note); }
        if (r.status === "REOPENED") await setStatus(x, r, "UNDER_REVIEW", "system", outcome.note);
        await setStatus(x, r, "DISMISSED", "system", outcome.note); counts.cleared++; continue;
      }
      if (r.status === "COMPLETED") { await setStatus(x, r, "VERIFIED", "system", outcome.note); counts.verified++; }
      else if (r.status === "IN_PROGRESS") { await setStatus(x, r, "COMPLETED", "system", outcome.note); await setStatus(x, r, "VERIFIED", "system", outcome.note); counts.verified++; }
      else if (["DETECTED", "UNDER_REVIEW", "ASSIGNED", "APPROVAL_REQUIRED", "APPROVED"].includes(r.status)) { await setStatus(x, r, "DISMISSED", "system", "cleared before it was worked"); counts.cleared++; }
      else if (r.status === "REOPENED") { await setStatus(x, r, "UNDER_REVIEW", "system", "cleared"); await setStatus(x, r, "DISMISSED", "system", "cleared"); counts.cleared++; }
    }
    return { id: x.key, found: found.length, ...counts };
  });

  const list = op({ name: "action-list", perm: ["dental.view"] }, async (x, i: { status?: string }) => {
    const rows = (await x.c.query("select * from action_items where org_id=$1 and ($2::text is null or status=$2) order by severity, last_detected_at desc limit 501", [x.orgId, i.status ?? null])).rows; const truncated = rows.length > 500; if (truncated) rows.pop();
    const money = canMoney(x); // money figures and billing problems are for people who may see billing
    return { truncated, actions: rows.filter((r) => money || !FINANCIAL.has(r.category)).map((r) => { const v = view(r as Rec); return money ? v : { ...v, impactMinor: null, currency: null }; }) };
  });

  const move = op({ name: "action-move", perm: ["dental.admin", "dental.front_desk", "dental.billing.manage", "dental.assist", "dental.treat"], write: true, entity: "action" }, async (x, i: Rec) => {
    const id = str(i.actionId, "actionId", 120);
    const r = (await x.c.query("select * from action_items where org_id=$1 and id=$2 for update", [x.orgId, id])).rows[0] as Rec | undefined; if (!r) throw notFound("action");
    if (FINANCIAL.has(r.category) && !canMoney(x)) throw new DomainError("FORBIDDEN", "billing actions need billing access");
    checkRev(r, i.expectedRev);
    const to = oneOf(i.to, "to", ["UNDER_REVIEW", "ASSIGNED", "IN_PROGRESS", "COMPLETED", "DISMISSED", "REOPENED"] as const);
    const note = i.note ? str(i.note, "note", 300) : null;
    if (to === "DISMISSED") { if (!note) throw new DomainError("REASON_REQUIRED", "say why it is dismissed"); if (r.severity === "P0" && !x.p.permissions.includes("dental.admin")) throw new DomainError("FORBIDDEN", "only an administrator dismisses a P0 safety action"); }
    const assignedTo = to === "ASSIGNED" ? ident(i.assignedTo, "assignedTo") : null;
    if (!businessMetrics.canTransitionAction(r.status as Status, to)) throw new DomainError("INVALID_TRANSITION", `${r.status} cannot become ${to}`);
    if (to === "COMPLETED" && !note) throw new DomainError("REASON_REQUIRED", "say what was done");
    await setStatus(x, r, to, x.p.userId, note, { assignedTo, byUser: to === "DISMISSED" });
    return view((await x.c.query("select * from action_items where org_id=$1 and id=$2", [x.orgId, id])).rows[0] as Rec);
  });

  const history = op({ name: "action-history", perm: ["dental.view"] }, async (x, i: { actionId: string }) => {
    const r = (await x.c.query("select category from action_items where org_id=$1 and id=$2", [x.orgId, i.actionId])).rows[0] as Rec | undefined; if (!r) throw notFound("action");
    if (FINANCIAL.has(r.category) && !canMoney(x)) throw new DomainError("FORBIDDEN", "billing actions need billing access");
    return { events: (await x.c.query("select from_status, to_status, actor, note, at from action_events where org_id=$1 and action_id=$2 order by id", [x.orgId, i.actionId])).rows.map((e) => ({ from: e.from_status, to: e.to_status, actor: e.actor, note: e.note, at: (e.at as Date).toISOString() })) };
  });

  return { actionScan: scan, actionList: list, actionMove: move, actionHistory: history };
}
