import { DomainError, applyEvent } from "@kiorly/vertical-framework";
import { acceptPlan, appointmentMachine, caseAcceptance, checkMove, checkRxTemplate, compareOptions, consentSupports, draftPlan, draftRx, labReadiness, signConsent, splitStatement, unscheduled, visitColour, OPTION_LABELS, STARTER_RX_TEMPLATES, ageYearsAt } from "@kiorly/dental-domain";
import type { Appointment, ConsentRecord, ConsentTemplate, PriceList, RxTemplateItem, TreatmentPlan } from "@kiorly/dental-domain";
import { emit } from "./outbox.ts";
import { requirePhotoConsent } from "./records.ts";
import { clinicDay, arr, bad, checkRev, ident, isoDate, num, obj, oneOf, patientDob, row, str , assertChartRead } from "./core.ts";
import type { Ctx, Op, Rec } from "./core.ts";
import { vr, view } from "./vrecords.ts";
import { addDays, dayBounds, localDate } from "./clinic-time.ts";
import { dayFigures } from "./day-figures.ts";

/** Wave 2 clinical rows: D01 calendar moves, D02 plan options, D03 unscheduled worklist and acceptance, D04 provider splits, D05 image annotations and compare, D06 perio trend, D08 lab readiness, D09 prescription templates, S16 patient acceptance (service plane). */
const SCHED = ["dental.front_desk", "dental.plan", "dental.assist", "dental.admin"];
/** Choosing one option closes the others of its decision: a presented sibling is DECLINED, a draft one CANCELLED (each through the plan state machine). */
export async function closeSiblingOptions(x: Ctx, group: string, keepId: string): Promise<void> {
  for (const s of (await x.c.query("select id, plan from plans where org_id=$1 and option_group=$2 and id<>$3 and clinical_state in ('DRAFT','PRESENTED')", [x.orgId, group, keepId])).rows) { const sp = s.plan as TreatmentPlan; const ev = sp.clinical.state === "PRESENTED" ? "decline" : "cancel"; const n = { ...sp, clinical: applyEvent({ name: "dental-treatment-plan", initial: "DRAFT", terminal: [], transitions: { DRAFT: { cancel: "CANCELLED" }, PRESENTED: { decline: "DECLINED" } } }, sp.clinical, ev, { key: `${x.key}:${s.id}`, actor: "system", at: x.now }).entity }; await x.c.query("update plans set plan=$3, clinical_state=$4, rv=rv+1 where org_id=$1 and id=$2", [x.orgId, s.id, JSON.stringify(n), n.clinical.state]); }
}
async function prices(x: Ctx): Promise<PriceList> { const r = await x.c.query("select value from config where org_id=$1 and key='price_list' order by version desc limit 1", [x.orgId]); return r.rowCount ? r.rows[0].value : { currency: (await x.cfg()).currency, pricesMinor: {} }; }
async function downtime(x: Ctx) { return (await vr.list(x.c, x.orgId, "downtime", { state: "OPEN" })).map((r) => ({ chairId: r.data.resourceRef as string, start: r.data.startsAt as string, end: (r.data.endsAt as string | undefined) ?? "2999-01-01T00:00:00.000Z" })); }

export function clinicalWcApi(op: Op) {
  // ------------------------------------------------------------------ D01 calendar
  const calendar = op({ name: "calendar-day", perm: ["dental.view"] }, async (x, i: { date?: string; days?: number | string }) => {
    const cfg = await x.cfg(); const today = localDate(x.now, cfg.timezone); const date = i.date || today;
    if (!/^\d{4}-\d{2}-\d{2}$/.test(date)) throw bad("date must be YYYY-MM-DD");
    const days = Number(i.days ?? 1); if (!Number.isInteger(days) || days < 1 || days > 31) throw bad("days must be 1 to 31");
    const b = { start: dayBounds(date, cfg.timezone, cfg.dayStartHour, cfg.dayEndHour).start, end: dayBounds(addDays(date, days - 1), cfg.timezone, cfg.dayStartHour, cfg.dayEndHour).end };
    // whole local days for the list, so a visit booked outside the configured hours (an emergency) is still shown
    const from = dayBounds(date, cfg.timezone, 0, 24).start, to = dayBounds(addDays(date, days - 1), cfg.timezone, 0, 24).end;
    const chairs = (await x.c.query("select id, label, status, branch_id as \"branchId\" from chairs where org_id=$1 order by label", [x.orgId])).rows;
    chairs.sort((a, b) => String(a.label).localeCompare(String(b.label), "en", { numeric: true })); // "Chair 2" before "Chair 10"
    const appts = (await x.c.query("select a.*, p.profile->>'fullName' n from appointments a left join patients p on p.org_id=a.org_id and p.patient_ref=a.patient_ref where a.org_id=$1 and a.starts_at < $3 and a.ends_at > $2 and a.state not in ('CANCELLED','RESCHEDULED') order by a.starts_at", [x.orgId, from, to])).rows;
    const planIds = [...new Set(appts.map((a) => (a.appointment as Appointment).planId).filter(Boolean))];
    const plans = new Map<string, TreatmentPlan>((await x.c.query("select id, plan from plans where org_id=$1 and id = any($2::text[])", [x.orgId, planIds])).rows.map((r) => [r.id as string, r.plan as TreatmentPlan]));
    const appointments = appts.map((a) => {
      const ap = a.appointment as Appointment; const items = ap.planId ? (plans.get(ap.planId)?.items ?? []).filter((it) => ap.itemIds.includes(it.id)) : [];
      return { id: a.id, rev: a.rv, patientRef: a.patient_ref, patientName: a.n ?? a.patient_ref, chairId: a.chair_id, dentistId: a.dentist_id, start: ap.start, end: ap.end, state: ap.state.state, reason: ap.reason, colour: visitColour(ap.procedureCodes), procedureCodes: ap.procedureCodes,
        teeth: [...new Set(items.map((it) => it.tooth).filter((n): n is number => typeof n === "number"))], seatedAt: ap.state.history.find((h) => h.to === "IN_CHAIR")?.at ?? null };
    });
    const down = (await downtime(x)).filter((d) => d.start < b.end && d.end > b.start);
    const waiting = (await vr.list(x.c, x.orgId, "waitlist", { state: "WAITING" })).map((r) => r.data as { priority?: string });
    return { date, days, today, now: x.now, timezone: cfg.timezone, dayStartHour: cfg.dayStartHour, dayEndHour: cfg.dayEndHour, dayStart: b.start, dayEnd: b.end, turnoverMinutes: cfg.chairTurnoverMinutes, chairs, downtime: down,
      dentists: [...new Set(appts.map((a) => a.dentist_id as string))].sort(), appointments,
      figures: dayFigures({ appointments, chairs, downtime: down, ...(days === 1 ? { open: { start: b.start, end: b.end } } : {}) }),
      waitlist: { waiting: waiting.length, urgent: waiting.filter((w) => w.priority === "URGENT").length } };
  });
  /** Drop on the calendar: same appointment id, new chair and time. The domain check gives the reason; the exclusion constraint is the real guarantee under concurrency. */
  const move = op({ name: "move-appointment", perm: SCHED, write: true, entity: "appointment" }, async (x, i: Rec) => {
    const id = ident(i.appointmentId, "appointmentId"); const r = await row(x.c, "appointments", x.orgId, id, true); checkRev(r, i.expectedRev);
    const a = r.appointment as Appointment; const start = isoDate(i.start, "start"); const end = i.end ? isoDate(i.end, "end") : new Date(Date.parse(start) + (Date.parse(a.end) - Date.parse(a.start))).toISOString();
    const chairId = i.chairId ? ident(i.chairId, "chairId") : a.chairId; const dentistId = i.dentistId ? ident(i.dentistId, "dentistId") : a.dentistId;
    const ch = (await x.c.query("select status from chairs where org_id=$1 and id=$2", [x.orgId, chairId])).rows[0]; if (!ch) throw new DomainError("NOT_FOUND", "chair"); if (ch.status !== "ACTIVE") throw new DomainError("CHAIR_UNAVAILABLE", "the chair is not active");
    const cfg = await x.cfg(); const b = dayBounds(localDate(start, cfg.timezone), cfg.timezone, cfg.dayStartHour, cfg.dayEndHour);
    const others = (await x.c.query("select id, chair_id, dentist_id, starts_at, ends_at from appointments where org_id=$1 and state in ('BOOKED','CONFIRMED','CHECKED_IN','IN_CHAIR') and starts_at < $3 and ends_at > $2", [x.orgId, new Date(Date.parse(start) - 86_400_000).toISOString(), new Date(Date.parse(end) + 86_400_000).toISOString()])).rows
      .map((o) => ({ id: o.id as string, chairId: o.chair_id as string, dentistId: o.dentist_id as string, start: (o.starts_at as Date).toISOString(), end: (o.ends_at as Date).toISOString(), active: true }));
    const why = checkMove({ id, chairId, dentistId, start, end, state: a.state.state }, others, { turnoverMinutes: cfg.chairTurnoverMinutes, now: x.now, dayStart: b.start, dayEnd: b.end, downtime: await downtime(x) });
    if (why.length) throw Object.assign(new DomainError(why.includes("NOT_MOVABLE") ? "INVALID_TRANSITION" : "SLOT_UNAVAILABLE", why.join(",")), {});
    const next: Appointment = { ...a, chairId, dentistId, start, end };
    const tail = new Date(Date.parse(end) + cfg.chairTurnoverMinutes * 60_000).toISOString();
    await x.c.query("update chair_bookings set chair_id=$3, starts_at=$4, ends_at=$5, turnover_minutes=$6, during=tstzrange($4::timestamptz,$7::timestamptz,'[)') where org_id=$1 and id=$2", [x.orgId, id, chairId, start, end, cfg.chairTurnoverMinutes, tail]);
    await x.c.query("update appointments set appointment=$3, chair_id=$4, dentist_id=$5, starts_at=$6, ends_at=$7, rv=rv+1 where org_id=$1 and id=$2", [x.orgId, id, JSON.stringify(next), chairId, dentistId, start, end]);
    await x.c.query("update reminders set scheduled_for = scheduled_for + ($3::timestamptz - $4::timestamptz) where org_id=$1 and appointment_id=$2 and state='PENDING'", [x.orgId, id, start, a.start]);
    await emit(x.c, x.orgId, "DentalAppointmentStateChanged", { appointmentId: id, chairId, state: a.state.state, start, at: x.now }, `DentalAppointmentStateChanged:${id}:moved:${x.key}`, x.now);
    return { id, rev: r.rv + 1, appointment: next };
  });
  void applyEvent; void appointmentMachine;

  // ------------------------------------------------------------------ D02 plan options
  const alternative = op({ name: "add-plan-option", perm: ["dental.plan"], write: true, entity: "plan" }, async (x, i: Rec) => {
    const base = await row(x.c, "plans", x.orgId, ident(i.basePlanId, "basePlanId"), true); const bp = base.plan as TreatmentPlan;
    if (!["DRAFT", "PRESENTED"].includes(bp.clinical.state)) throw new DomainError("INVALID_TRANSITION", "options are added before a plan is accepted");
    const group = base.option_group ?? base.id; const used = (await x.c.query("select option_label from plans where org_id=$1 and (option_group=$2 or id=$2)", [x.orgId, group])).rows.map((r) => r.option_label ?? "A");
    if (!base.option_group) await x.c.query("update plans set option_group=$3, option_label='A' where org_id=$1 and id=$2", [x.orgId, base.id, group]);
    const label = OPTION_LABELS.find((l) => !used.includes(l) && l !== "A"); if (!label) throw bad("at most four options");
    const id = ident(i.planId, "planId"); const plan = draftPlan({ id, patientRef: bp.patientRef, items: arr(i.items, "items") });
    await x.c.query("insert into plans(org_id,id,patient_ref,clinical_state,plan,applied_keys,option_group,option_label) values($1,$2,$3,$4,$5,$6,$7,$8)", [x.orgId, id, bp.patientRef, plan.clinical.state, JSON.stringify(plan), JSON.stringify([x.key]), group, label]);
    return { id, optionGroup: group, label, plan };
  });
  const options = op({ name: "plan-options", perm: ["dental.view"] }, async (x, i: { planId: string }) => {
    const p = await row(x.c, "plans", x.orgId, i.planId); const group = p.option_group ?? p.id;
    const rows = (await x.c.query("select * from plans where org_id=$1 and (option_group=$2 or id=$2) order by option_label nulls first", [x.orgId, group])).rows;
    if (rows.length < 2) return { optionGroup: group, options: [] };
    return { optionGroup: group, options: compareOptions(rows.map((r) => ({ plan: r.plan as TreatmentPlan, label: r.option_label ?? "A" })), await prices(x)) };
  });

  // ------------------------------------------------------------------ D03 worklist and acceptance
  const worklist = op({ name: "unscheduled-treatment", perm: ["dental.view"] }, async (x) => {
    const plans = (await x.c.query("select plan from plans where org_id=$1 and clinical_state in ('ACCEPTED','IN_PROGRESS')", [x.orgId])).rows.map((r) => r.plan as TreatmentPlan);
    const sched = new Set<string>(); for (const r of (await x.c.query("select appointment from appointments where org_id=$1 and state in ('BOOKED','CONFIRMED','CHECKED_IN','IN_CHAIR') and starts_at >= $2", [x.orgId, x.now])).rows) { const a = r.appointment as Appointment; for (const it of a.itemIds) sched.add(`${a.planId}:${it}`); }
    const items = unscheduled(plans, sched, x.now); const names = new Map<string, string>((await x.c.query("select patient_ref, profile->>'fullName' n, profile->>'phone' ph from patients where org_id=$1 and patient_ref = any($2::text[])", [x.orgId, items.map((i) => i.patientRef)])).rows.map((r) => [r.patient_ref, r.n ?? r.patient_ref]));
    return { items: items.map((i) => ({ ...i, patientName: names.get(i.patientRef) ?? i.patientRef })) };
  });
  const acceptance = op({ name: "case-acceptance", perm: ["dental.admin", "dental.plan", "dental.billing.view"] }, async (x, i: { from?: string; to?: string }) =>
    caseAcceptance((await x.c.query("select plan from plans where org_id=$1 and created_at >= $2 and created_at < $3", [x.orgId, i.from ?? "1970-01-01", i.to ?? "2999-01-01"])).rows.map((r) => r.plan as TreatmentPlan)));

  // ------------------------------------------------------------------ D04 provider splits (records and statements, never a payout)
  const splitSet = op({ name: "set-provider-split", perm: ["dental.admin"], write: true, flag: "dental.provider_splits", entity: "provider-split" }, async (x, i: Rec) => {
    const providerRef = ident(i.providerRef, "providerRef"); const rule = { providerRef, percentBps: num(i.percentBps, "percentBps"), basis: oneOf(i.basis ?? "COLLECTED", "basis", ["COLLECTED", "PRODUCED"]), validFrom: str(i.validFrom, "validFrom", 10) };
    splitStatement([], [rule], "2999-01-01"); if (!Number.isInteger(rule.percentBps) || rule.percentBps < 0 || rule.percentBps > 10_000) throw bad("percentBps 0 to 10000");
    const id = `${providerRef}:${rule.validFrom}`; const ex = await vr.find(x.c, x.orgId, "split_rule", id);
    return view(ex ? await vr.update(x, "split_rule", id, rule) : await vr.put(x, "split_rule", id, rule));
  });
  const splitStatementOp = op({ name: "provider-split-statement", perm: ["dental.admin"], audit: true, entity: "provider-split" }, async (x, i: { month: string }) => {
    if (!/^\d{4}-\d{2}$/.test(i.month ?? "")) throw bad("month is YYYY-MM"); const { timezone: tz, currency } = await x.cfg(); const first = `${i.month}-01`; const next = new Date(Date.UTC(Number(i.month.slice(0, 4)), Number(i.month.slice(5, 7)), 1)).toISOString().slice(0, 10);
    const within = (at: string) => { const d = localDate(at, tz); return d >= first && d < next; }; const excluded = new Set<string>();
    const invs = (await x.c.query("select provider_ref, invoice from invoices where org_id=$1 and status='ISSUED' and provider_ref is not null", [x.orgId])).rows;
    const by = new Map<string, { producedMinor: number; collectedMinor: number }>();
    for (const r of invs) { const v = r.invoice; if (v.currency !== currency) { if (within(v.issuedAt) || v.receipts.some((q: Rec) => within(q.at))) excluded.add(v.currency); continue; } const cur = by.get(r.provider_ref) ?? { producedMinor: 0, collectedMinor: 0 };
      if (within(v.issuedAt)) cur.producedMinor += v.lines.reduce((a: number, l: Rec) => a + l.qty * l.unitMinor - l.discountMinor, 0);
      for (const rc of v.receipts) if (within(rc.at)) cur.collectedMinor += rc.kind === "PAYMENT" ? rc.amountMinor : -rc.amountMinor;
      by.set(r.provider_ref, cur); }
    const rules = (await vr.list(x.c, x.orgId, "split_rule")).map((r) => r.data);
    return { month: i.month, currency, excludedCurrencies: [...excluded], note: "Statement only: Kiorly Dental never pays anyone out.", lines: splitStatement([...by].map(([providerRef, v]) => ({ providerRef, ...v })), rules, next) };
  });

  // ------------------------------------------------------------------ D05 image annotations, photo compare, viewer link
  const annotate = op({ name: "annotate-image", perm: ["dental.chart"], write: true, entity: "attachment" }, async (x, i: Rec) => {
    const att = (await x.c.query("select id, patient_ref, mime from attachments where org_id=$1 and id=$2 and archived_at is null", [x.orgId, ident(i.attachmentId, "attachmentId")])).rows[0]; if (!att) throw new DomainError("NOT_FOUND", "attachment");
    if (!String(att.mime).startsWith("image/")) throw bad("only images are annotated");
    const kind = oneOf(i.kind, "kind", ["LINE", "POINT", "TEXT"]); const pts = arr<Rec>(i.points ?? [], "points").map((p) => ({ x: num(p.x, "x"), y: num(p.y, "y") }));
    if (kind === "LINE" && pts.length !== 2) throw bad("a measurement line has two points"); if (pts.some((p) => p.x < 0 || p.y < 0 || p.x > 1 || p.y > 1)) throw bad("points are fractions of the image (0 to 1)");
    const mmPerUnit = i.mmPerImageWidth === undefined ? null : num(i.mmPerImageWidth, "mmPerImageWidth");
    const lengthMm = kind === "LINE" && mmPerUnit ? Math.round(Math.hypot(pts[1]!.x - pts[0]!.x, pts[1]!.y - pts[0]!.y) * mmPerUnit * 10) / 10 : null;
    const id = ident(i.annotationId, "annotationId");
    return view(await vr.put(x, "annotation", id, { attachmentId: att.id, kind, points: pts, label: i.label ? str(i.label, "label", 120) : null, lengthMm, calibrated: !!mmPerUnit, by: x.p.userId, at: x.now, note: "Measurement on an image is an aid, not a diagnostic device; calibration is the user's." }, { patientRef: att.patient_ref }));
  });
  const annotations = op({ name: "list-annotations", perm: ["dental.view"] }, async (x, i: { attachmentId: string }) => ({ annotations: (await x.c.query("select * from vertical_records where org_id=$1 and kind='annotation' and data->>'attachmentId'=$2 order by created_at", [x.orgId, i.attachmentId])).rows.map((r) => view(r as Rec)) }));
  const compare = op({ name: "photo-compare", perm: ["dental.view"], audit: true, entity: "attachment" }, async (x, i: { patientRef: string; before: string; after: string }) => {
    const rows = (await x.c.query("select id, patient_ref, kind, filename, mime, created_at, teeth from attachments where org_id=$1 and id = any($2::text[]) and archived_at is null", [x.orgId, [i.before, i.after]])).rows;
    if (rows.length !== 2 || rows.some((r) => r.patient_ref !== i.patientRef)) throw new DomainError("NOT_FOUND", "both images of this patient");
    if (rows.some((r) => r.kind === "PHOTO")) await requirePhotoConsent(x, String(i.patientRef)); // a PHOTO on either side needs an active PHOTO_USE consent
    const by = (id: string) => rows.find((r) => r.id === id)!; return { before: by(i.before), after: by(i.after), daysApart: Math.round((new Date(by(i.after).created_at).getTime() - new Date(by(i.before).created_at).getTime()) / 86_400_000) };
  });
  const viewerLink = op({ name: "imaging-viewer-link", perm: ["dental.view"] }, async (x) => {
    if (!x.flags.has("dental.imaging")) throw new DomainError("FEATURE_DISABLED", "dental.imaging is off: the Radiology ImagingPort adapter and devices are not validated");
    throw new DomainError("INTEGRATION_NOT_CONFIGURED", "the Radiology viewer link needs the real ImagingPort adapter");
  });

  // ------------------------------------------------------------------ D06 perio trend
  /** Perio charts of one patient, newest first: ids, versions, status and when taken only (the staff app picks two for the exam-to-exam comparison). */
  const perioList = op({ name: "perio-list", perm: ["dental.view"] }, async (x, i: { patientRef: string }) => { await assertChartRead(x); return {
    charts: (await x.c.query("select id, version, status, meta, created_at from perio_charts where org_id=$1 and patient_ref=$2 order by created_at desc, version desc limit 50", [x.orgId, ident(i.patientRef, "patientRef")])).rows
      .map((c) => ({ id: c.id as string, version: c.version as number, status: c.status as string, takenAt: (c.meta?.takenAt as string | undefined) ?? (c.created_at as Date).toISOString() })) }; });
  const perioTrend = op({ name: "perio-trend", perm: ["dental.view"] }, async (x, i: { patientRef: string }) => {
    await assertChartRead(x);
    const charts = (await x.c.query("select id, version, status, findings, meta from perio_charts where org_id=$1 and patient_ref=$2 order by version desc limit 4", [x.orgId, i.patientRef])).rows.reverse();
    const sites: Record<string, (number | null)[]> = {};
    charts.forEach((c, n) => { for (const [tooth, arrT] of Object.entries(c.findings as Rec)) { const t = (arrT as Rec[])[0]; for (const [s, m] of Object.entries(t?.sites ?? {})) { const k = `${tooth}${s}`; (sites[k] ??= Array(charts.length).fill(null))[n] = (m as Rec).pdMm; } } });
    const worsened = Object.entries(sites).filter(([, v]) => v.length > 1 && v.at(-1) !== null && v.at(-2) !== null && (v.at(-1)! - v.at(-2)!) >= 2).map(([k]) => k);
    return { charts: charts.map((c) => ({ id: c.id, version: c.version, status: c.status, takenAt: c.meta.takenAt })), sites, worsenedBy2mm: worsened, note: "The software never assigns a stage or grade." };
  });

  // ------------------------------------------------------------------ D08 lab readiness
  const labReady = op({ name: "lab-readiness", perm: ["dental.view"] }, async (x, i: { from?: string; to?: string; warnDays?: number }) => {
    const from = i.from ?? x.now, to = i.to ?? new Date(Date.parse(x.now) + 14 * 86_400_000).toISOString();
    const cases = (await x.c.query("select work_order from work_orders where org_id=$1", [x.orgId])).rows.map((r) => ({ id: r.work_order.id, state: r.work_order.lifecycle.state, dueAt: r.work_order.dueAt, planId: r.work_order.planId, planItemIds: r.work_order.planItemIds ?? [] }));
    const visits = (await x.c.query("select id, appointment from appointments where org_id=$1 and state in ('BOOKED','CONFIRMED') and starts_at >= $2 and starts_at < $3 order by starts_at", [x.orgId, from, to])).rows;
    return { visits: visits.map((v) => { const a = v.appointment as Appointment; const st = labReadiness({ start: a.start, ...(a.planId ? { planId: a.planId } : {}), itemIds: a.itemIds }, cases, i.warnDays ? Number(i.warnDays) : 2); return { appointmentId: v.id, start: a.start, patientRef: a.patientRef, cases: st, flag: st.some((c) => c.status === "LATE") ? "LATE" : st.some((c) => c.status === "AT_RISK") ? "AT_RISK" : st.length ? "READY" : "NONE" }; }).filter((v) => v.flag !== "NONE") };
  });

  // ------------------------------------------------------------------ D09 prescription templates
  const RX = { perm: ["dental.prescribe", "dental.admin"], write: true as const, flag: "dental.rx_templates", entity: "rx-template" };
  const rxSeed = op({ name: "seed-rx-templates", ...RX }, async (x) => { let n = 0; for (const [k, t] of STARTER_RX_TEMPLATES.entries()) { const id = `starter-${k + 1}`; if (await vr.find(x.c, x.orgId, "rx_template", id)) continue; await vr.put(x, "rx_template", id, { ...t, reviewedBy: null }, { state: "DRAFT" }); n++; } return { id: "rx-templates", created: n }; });
  const rxCreate = op({ name: "create-rx-template", ...RX }, async (x, i: Rec) => { const t = { name: str(i.name, "name", 80), indication: str(i.indication, "indication", 300), items: arr<RxTemplateItem>(i.items, "items") }; const issues = checkRxTemplate(t); if (issues.length) throw new DomainError("RX_INVALID", issues.join("; ")); return view(await vr.put(x, "rx_template", ident(i.templateId, "templateId"), { ...t, reviewedBy: null }, { state: "DRAFT" })); });
  const rxApprove = op({ name: "approve-rx-template", perm: ["dental.admin"], write: true, flag: "dental.rx_templates", entity: "rx-template" }, async (x, i: Rec) => { const r = await vr.get(x.c, x.orgId, "rx_template", ident(i.templateId, "templateId"), true); const issues = checkRxTemplate(r.data); if (issues.length) throw new DomainError("RX_INVALID", issues.join("; ")); return view(await vr.update(x, "rx_template", r.id, { ...r.data, reviewedBy: str(i.reviewedBy, "reviewedBy", 120), reviewedAt: x.now }, { state: "APPROVED", expectedRev: i.expectedRev })); });
  const rxList = op({ name: "list-rx-templates", perm: ["dental.view"] }, async (x) => ({ templates: (await vr.list(x.c, x.orgId, "rx_template")).map(view) }));
  const rxFrom = op({ name: "prescription-from-template", perm: ["dental.prescribe"], write: true, flag: "dental.rx_templates", entity: "prescription" }, async (x, i: Rec) => {
    if (x.p.credentialStatus !== "VERIFIED") throw new DomainError("CREDENTIAL_REQUIRED", "prescription records need a verified clinical credential");
    const t = await vr.get(x.c, x.orgId, "rx_template", ident(i.templateId, "templateId")); if (t.state !== "APPROVED") throw new DomainError("TEMPLATE_NOT_APPROVED", "this template has not been reviewed by the dental lead");
    const id = ident(i.prescriptionId, "prescriptionId"); const patientRef = ident(i.patientRef, "patientRef"); await patientDob(x.c, x.orgId, patientRef);
    const rx = draftRx({ id, patientRef, prescriberId: x.p.userId, items: t.data.items, indication: t.data.indication, at: x.now });
    await x.c.query("insert into prescriptions(org_id,id,patient_ref,status,rx) values($1,$2,$3,$4,$5)", [x.orgId, id, patientRef, rx.status, JSON.stringify({ ...rx, fromTemplate: t.id })]);
    return { id, prescription: rx, note: "A DRAFT record: the prescriber checks allergies and issues it. Not an electronic prescription." };
  });

  // ------------------------------------------------------------------ S16 patient accepts a presented plan in the app (service plane, Dental side)
  const patientAccept = op({ name: "patient-accept-plan", perm: ["dental.patient_service"], write: true, entity: "plan" }, async (x, i: Rec) => {
    if (!x.flags.has("dental.patient_app")) throw new DomainError("FEATURE_DISABLED", "dental.patient_app is off for this organisation");
    const ref = ident(i.patientRef, "patientRef"), user = ident(i.kiorlyUserRef, "kiorlyUserRef");
    if (!(await x.c.query("select 1 from patient_links where org_id=$1 and kiorly_user_ref=$2 and patient_ref=$3 and revoked_at is null", [x.orgId, user, ref])).rowCount) throw new DomainError("NOT_LINKED", "this account is not linked to that patient record");
    const pr = await row(x.c, "plans", x.orgId, ident(i.planId, "planId"), true); const plan = pr.plan as TreatmentPlan;
    if (plan.patientRef !== ref) throw new DomainError("NOT_FOUND", "plan"); if (plan.clinical.state !== "PRESENTED") throw new DomainError("INVALID_TRANSITION", "only a presented plan is accepted");
    const minor = ageYearsAt(await patientDob(x.c, x.orgId, ref), await clinicDay(x)) < (await x.cfg()).minorAgeYears; if (minor) throw new DomainError("GUARDIAN_REQUIRED", "a minor's plan is accepted at the clinic with a guardian");
    const tr = (await x.c.query("select template from consent_templates where org_id=$1 and status='APPROVED' and kind in ('TREATMENT_PLAN','GENERAL_TREATMENT') order by case kind when 'TREATMENT_PLAN' then 0 else 1 end limit 1", [x.orgId])).rows[0];
    if (!tr) throw new DomainError("TEMPLATE_NOT_APPROVED", "no consent form approved by legal review");
    const t = tr.template as ConsentTemplate; const cid = `app-${x.key}`.slice(0, 80);
    const c = signConsent(t, { id: cid, patientRef: ref, patientIsMinor: false, by: "PATIENT", signerName: str(i.signerName, "signerName", 120), method: "TYPED", signature: str(i.signature, "signature", 2000), locale: i.locale === "en" ? "en" : "ar", at: x.now, planId: plan.id });
    await x.c.query("insert into consents(org_id,id,patient_ref,template_id,kind,consent) values($1,$2,$3,$4,$5,$6)", [x.orgId, cid, ref, t.id, t.kind, JSON.stringify({ ...c, channel: "PATIENT_APP" })]);
    if (!consentSupports(c as ConsentRecord, ref, { planId: plan.id }).ok) throw new DomainError("CONSENT_REQUIRED", "consent");
    const a = acceptPlan(plan, { by: "PATIENT", consentRef: cid, patientIsMinor: false }, { key: x.key, actor: `patient:${user}`, at: x.now });
    await x.c.query("update plans set plan=$3, clinical_state=$4, rv=rv+1 where org_id=$1 and id=$2", [x.orgId, plan.id, JSON.stringify(a), a.clinical.state]);
    if (pr.option_group) await closeSiblingOptions(x, pr.option_group, plan.id);
    await emit(x.c, x.orgId, "DentalTreatmentPlanAccepted", { planId: a.id, patientRef: ref, version: a.version, acceptedDigest: a.acceptedDigest, acceptedAt: x.now }, `DentalTreatmentPlanAccepted:${a.id}:${a.version}`, x.now);
    return { id: plan.id, state: a.clinical.state, consentId: cid };
  });
  void obj;
  return { calendar, moveAppointment: move, addPlanOption: alternative, planOptions: options, unscheduledWorklist: worklist, caseAcceptanceOp: acceptance, splitSet, splitStatement: splitStatementOp, annotateImage: annotate, listAnnotations: annotations, photoCompare: compare, viewerLink, perioTrend, labReadinessOp: labReady, rxSeed, rxCreate, rxApprove, rxList, rxFrom, patientAcceptPlan: patientAccept, perioList };
}
