import { businessMetrics } from "@kiorly/engines";
import { PROCEDURES, balance, invoiceTotal, lineTotal } from "@kiorly/dental-domain";
import type { Claim, Invoice, TreatmentPlan } from "@kiorly/dental-domain";
import { DomainError } from "@kiorly/vertical-framework";
import { bad, clinicDay } from "./core.ts";
import { addDays, localDate, openDayCount, periodBounds } from "./clinic-time.ts";
import type { Ctx, Op, Rec } from "./core.ts";

/**
 * Financial Intelligence and Executive Command Center read models. Every metric is computed from the practice's own records at the moment of the request, and
 * its drill-down returns the very rows the figure is summed from, so the two can never disagree. Each metric states formula, basis, currency, period, source,
 * freshness and whether it is actual or estimated. A cost that was never recorded stays unknown: it is never counted as zero.
 */
type Basis = "invoice" | "cash" | "open_items" | "estimate" | "count";
export interface MetricRow { ref: string; label: string; amountMinor?: number | null; value?: number | null; at?: string | null; patientRef?: string | null; detail?: Record<string, unknown> }
interface Metric {
  id: string; label: { en: string; ar: string }; unit: "MONEY" | "PERCENT" | "COUNT"; basis: Basis; estimated: boolean; formula: { en: string; ar: string }; source: string;
  value: number | null; completenessBps?: number; notes?: string[]; rows: MetricRow[]; extra?: Record<string, unknown>;
}

export const OPEN_WEEKDAYS = [6, 0, 1, 2, 3, 4]; // Saturday to Thursday; the practice calendar closes Friday (same rule as online booking)
const sum = (rows: MetricRow[]) => rows.reduce((a, r) => a + (r.amountMinor ?? 0), 0);
const pct = (num: number, den: number): number | null => (den > 0 ? Math.round((num / den) * 1000) / 10 : null);

/** `today` is the practice's own calendar day; from and to are clinic days, both inclusive. */
export function parsePeriod(today: string, from?: string, to?: string): { from: string; to: string } {
  const f = from ?? addDays(today, -30); const t = to ?? today;
  for (const d of [f, t]) if (!/^\d{4}-\d{2}-\d{2}$/.test(d) || Number.isNaN(Date.parse(d))) throw bad("from and to are YYYY-MM-DD");
  if (f > t) throw bad("from is after to");
  if (Date.parse(t) - Date.parse(f) > 366 * 86_400_000) throw bad("a period is at most one year");
  return { from: f, to: t };
}

/** A procedure that needs outside laboratory work is not costed until that lab price is recorded. */
export const needsLabCost = (code: string): boolean => !!PROCEDURES.find((p) => p.code === code)?.labWork;

async function load(x: Ctx, period: { from: string; to: string }) {
  const { currency: cur, timezone: tz } = await x.cfg();
  const invoices = (await x.c.query("select id, number, patient_ref, plan_id, invoice from invoices where org_id=$1 and status='ISSUED' order by number", [x.orgId])).rows as (Rec & { invoice: Invoice })[];
  const same = invoices.filter((r) => r.invoice.currency === cur);
  const others = invoices.filter((r) => r.invoice.currency !== cur);
  const otherCurrencies = [...new Set(others.map((r) => r.invoice.currency))];
  const inPeriod = (iso?: string) => { if (!iso) return false; const d = localDate(iso, tz); return d >= period.from && d <= period.to; };
  return { cur, tz, invoices: same, others, otherCurrencies, inPeriod };
}

async function metrics(x: Ctx, period: { from: string; to: string }): Promise<{ currency: string; metrics: Metric[]; otherCurrencies: string[]; profitability: Rec[] }> {
  const { cur, tz, invoices, others, otherCurrencies, inPeriod } = await load(x, period); const today = localDate(x.now, tz); const range = periodBounds(period.from, period.to, tz);
  const daysSince = (iso: string) => Math.max(0, Math.round((Date.parse(today) - Date.parse(localDate(iso, tz))) / 86_400_000));

  const booked: MetricRow[] = invoices.filter((r) => inPeriod(r.invoice.issuedAt)).map((r) => ({ ref: r.id, label: r.number, patientRef: r.patient_ref, at: r.invoice.issuedAt!, amountMinor: invoiceTotal(r.invoice) }));
  const cash: MetricRow[] = invoices.flatMap((r) => r.invoice.receipts.filter((p) => inPeriod(p.at)).map((p) => ({ ref: p.id, label: `${r.number} · ${p.method}`, patientRef: r.patient_ref, at: p.at, amountMinor: p.kind === "PAYMENT" ? p.amountMinor : -p.amountMinor, detail: { invoiceId: r.id, kind: p.kind } })));
  const open: MetricRow[] = invoices.filter((r) => balance(r.invoice) > 0).map((r) => ({ ref: r.id, label: r.number, patientRef: r.patient_ref, at: r.invoice.issuedAt!, amountMinor: balance(r.invoice), detail: { ageDays: daysSince(r.invoice.issuedAt!) } }));
  const ageing = businessMetrics.ageReceivables(open.map((r) => ({ balanceMinor: r.amountMinor!, currency: cur, dueDate: localDate(r.at!, tz) })), today, cur);

  // accepted treatment not yet invoiced: priced from the accepted quotation when there is one, otherwise from the current fee schedule; unpriced items are counted, not guessed
  const billed = new Set<string>(invoices.flatMap((r) => (r.plan_id ? r.invoice.lines.filter((l) => l.itemId).map((l) => `${r.plan_id}:${l.itemId}`) : [])));
  const plans = (await x.c.query("select plan from plans where org_id=$1 and clinical_state in ('ACCEPTED','IN_PROGRESS')", [x.orgId])).rows.map((r) => r.plan as TreatmentPlan);
  const quotes = new Map<string, Rec>((await x.c.query("select plan_id, currency, lines from quotations where org_id=$1 and status='ACCEPTED'", [x.orgId])).rows.map((r) => [r.plan_id as string, r as Rec]));
  const fees = (await x.c.query("select value from config where org_id=$1 and key='price_list' order by version desc limit 1", [x.orgId])).rows[0]?.value as { currency: string; pricesMinor: Record<string, number> } | undefined;
  const pipeline: MetricRow[] = []; let unpriced = 0;
  for (const p of plans) for (const it of p.items) {
    if (it.status === "CANCELLED" || billed.has(`${p.id}:${it.id}`)) continue;
    const q = quotes.get(p.id); const line = q && q.currency === cur ? (q.lines as { itemId: string; totalMinor: number }[]).find((l) => l.itemId === it.id) : undefined;
    const price = line?.totalMinor ?? (fees?.currency === cur ? fees.pricesMinor[it.procedureCode] : undefined);
    if (price === undefined) unpriced++;
    pipeline.push({ ref: `${p.id}:${it.id}`, label: it.procedureCode, patientRef: p.patientRef, amountMinor: price ?? null, detail: { priceFrom: line ? "ACCEPTED_QUOTATION" : price === undefined ? "UNKNOWN" : "FEE_SCHEDULE", status: it.status } });
  }

  const issued = (await x.c.query("select id, version, patient_ref, plan_id, total_minor, currency, status, issued_at from quotations where org_id=$1 and issued_at >= $2 and issued_at < $3 order by issued_at", [x.orgId, range.start, range.end])).rows;
  const decided = issued.filter((q) => q.status === "ACCEPTED" || q.status === "DECLINED");
  const quoteRows: MetricRow[] = decided.map((q) => ({ ref: q.id, label: `${q.plan_id} v${q.version}`, patientRef: q.patient_ref, at: (q.issued_at as Date).toISOString(), amountMinor: Number(q.total_minor), value: q.status === "ACCEPTED" ? 1 : 0, detail: { status: q.status } }));

  // chair utilisation: booked chair minutes over open chair minutes in the period (scheduled time, not measured chair time, so an estimate)
  const cfg = await x.cfg(); const chairs = (await x.c.query("select id, label from chairs where org_id=$1 and status='ACTIVE' order by label", [x.orgId])).rows;
  const openDays = openDayCount(period.from, period.to, OPEN_WEEKDAYS);
  const perChair = openDays * Math.max(0, cfg.dayEndHour - cfg.dayStartHour) * 60;
  const used = new Map<string, number>((await x.c.query("select chair_id, coalesce(sum(extract(epoch from (ends_at-starts_at))/60),0)::float m from chair_bookings where org_id=$1 and active and starts_at >= $2 and starts_at < $3 group by chair_id", [x.orgId, range.start, range.end])).rows.map((r) => [r.chair_id as string, r.m as number]));
  const chairRows: MetricRow[] = chairs.map((c) => ({ ref: c.id, label: c.label, value: pct(used.get(c.id) ?? 0, perChair), detail: { bookedMinutes: Math.round(used.get(c.id) ?? 0), openMinutes: perChair } }));
  const bookedMin = chairs.reduce((a, c) => a + (used.get(c.id) ?? 0), 0);

  // procedure profitability: invoiced revenue of a plan item against what was recorded as its cost (materials used, outside lab price)
  const mats = (await x.c.query("select plan_id, item_id, qty, unit_cost_minor, currency from material_usages where org_id=$1 and plan_id is not null", [x.orgId])).rows;
  const labs = (await x.c.query("select plan_id, item_id, cost_minor, currency from case_costs where org_id=$1", [x.orgId])).rows;
  const cost = new Map<string, { sum: number; unknown: boolean }>(); const labPriced = new Set<string>(labs.map((l) => `${l.plan_id}:${l.item_id}`));
  const bump = (k: string, v: number | null) => { const c = cost.get(k) ?? { sum: 0, unknown: false }; if (v === null) c.unknown = true; else c.sum += v; cost.set(k, c); };
  for (const m of mats) bump(`${m.plan_id}:${m.item_id}`, m.unit_cost_minor === null || m.currency !== cur ? null : Number(m.unit_cost_minor) * m.qty);
  for (const l of labs) bump(`${l.plan_id}:${l.item_id}`, l.currency !== cur ? null : Number(l.cost_minor));
  const lines: { code: string; ref: string; patientRef: string; revenue: number; cost: number | null; at: string }[] = [];
  for (const r of invoices) if (inPeriod(r.invoice.issuedAt)) for (const l of r.invoice.lines) {
    const c = l.itemId && r.plan_id ? cost.get(`${r.plan_id}:${l.itemId}`) : undefined;
    lines.push({ code: l.code, ref: `${r.id}:${l.id}`, patientRef: r.patient_ref, revenue: lineTotal(l), cost: c && !c.unknown && (!needsLabCost(l.code) || labPriced.has(`${l.itemId && r.plan_id ? `${r.plan_id}:${l.itemId}` : ""}`)) ? c.sum : null, at: r.invoice.issuedAt! });
  }
  const revenue = lines.reduce((a, l) => a + l.revenue, 0); const known = lines.filter((l) => l.cost !== null);
  const knownRevenue = known.reduce((a, l) => a + l.revenue, 0); const knownCost = known.reduce((a, l) => a + l.cost!, 0);
  const completeness = revenue > 0 ? Math.floor((knownRevenue * 10000) / revenue) : 0;
  const margin = businessMetrics.grossMargin({ revenueMinor: knownRevenue, directCostMinor: known.length ? knownCost : null, costCompletenessBps: completeness, currency: cur });
  const marginRows: MetricRow[] = lines.map((l) => ({ ref: l.ref, label: l.code, patientRef: l.patientRef, at: l.at, amountMinor: l.cost === null ? null : l.revenue - l.cost, detail: { revenueMinor: l.revenue, costMinor: l.cost } }));
  const byCode = new Map<string, { code: string; count: number; revenueMinor: number; knownRevenueMinor: number; knownCostMinor: number; unknownLines: number }>();
  for (const l of lines) { const e = byCode.get(l.code) ?? { code: l.code, count: 0, revenueMinor: 0, knownRevenueMinor: 0, knownCostMinor: 0, unknownLines: 0 }; e.count++; e.revenueMinor += l.revenue; if (l.cost === null) e.unknownLines++; else { e.knownRevenueMinor += l.revenue; e.knownCostMinor += l.cost; } byCode.set(l.code, e); }
  const names = new Map(PROCEDURES.map((p) => [p.code, p]));
  const profitability = [...byCode.values()].sort((a, b) => b.revenueMinor - a.revenueMinor).map((e) => ({ ...e, nameEn: names.get(e.code)?.nameEn ?? e.code, nameAr: names.get(e.code)?.nameAr ?? e.code,
    marginMinor: e.unknownLines === e.count ? null : e.knownRevenueMinor - e.knownCostMinor, marginPercent: e.knownRevenueMinor > 0 ? pct(e.knownRevenueMinor - e.knownCostMinor, e.knownRevenueMinor) : null }));

  const claims = (await x.c.query("select id, patient_ref, claim from claims where org_id=$1 and state in ('SUBMITTED','APPROVED','PARTIALLY_APPROVED')", [x.orgId])).rows as (Rec & { claim: Claim })[];
  const claimRows: MetricRow[] = claims.filter((c) => c.claim.currency === cur).map((c) => ({ ref: c.id, label: c.claim.payerId, patientRef: c.patient_ref, at: c.claim.createdAt, amountMinor: c.claim.approvedMinor ?? c.claim.claimedMinor, detail: { state: c.claim.state.state, basis: c.claim.approvedMinor ? "APPROVED" : "CLAIMED" } }));

  const m: Metric[] = [
    { id: "revenue.booked", label: { en: "Invoiced (booked)", ar: "المفوتر (المسجّل)" }, unit: "MONEY", basis: "invoice", estimated: false, source: "invoices (issued)", value: sum(booked), rows: booked,
      formula: { en: "Sum of invoices issued in the period. Not money received.", ar: "مجموع الفواتير الصادرة خلال الفترة. ليس المال المحصَّل." } },
    { id: "cash.collected", label: { en: "Collected (cash basis)", ar: "المحصَّل (على أساس النقد)" }, unit: "MONEY", basis: "cash", estimated: false, source: "invoice receipts (payments less refunds)", value: sum(cash), rows: cash,
      formula: { en: "Payments minus refunds recorded in the period, whatever invoice they belong to.", ar: "المدفوعات ناقص المبالغ المستردة المسجلة خلال الفترة أياً كانت الفاتورة." } },
    { id: "ar.outstanding", label: { en: "Owed to the practice", ar: "المستحق للعيادة" }, unit: "MONEY", basis: "open_items", estimated: false, source: "invoices (issued, with a balance), as of now", value: ageing.totalMinor, rows: open, extra: { ageing: ageing.buckets, asOf: today },
      formula: { en: "Balance of every issued invoice today, aged from the issue date (invoices carry no due date).", ar: "رصيد كل فاتورة صادرة اليوم، محسوب العمر من تاريخ الإصدار (الفواتير لا تحمل تاريخ استحقاق)." } },
    { id: "pipeline.unbilled", label: { en: "Accepted treatment not yet invoiced", ar: "علاج مقبول لم يُفوتر بعد" }, unit: "MONEY", basis: "estimate", estimated: true, source: "accepted plans, accepted quotations, fee schedule", value: sum(pipeline), rows: pipeline,
      completenessBps: pipeline.length ? Math.floor(((pipeline.length - unpriced) * 10000) / pipeline.length) : 10000, ...(unpriced ? { notes: [`${unpriced} item(s) have no price and are not counted`] } : {}),
      formula: { en: "Items of accepted plans without an invoice line, at the accepted quotation price, else the fee schedule. An estimate, not revenue.", ar: "بنود الخطط المقبولة التي لا تملك سطر فاتورة، بسعر عرض السعر المقبول وإلا بقائمة الأسعار. تقدير وليس إيراداً." } },
    { id: "quotations.acceptance", label: { en: "Quotation acceptance", ar: "قبول عروض الأسعار" }, unit: "PERCENT", basis: "count", estimated: false, source: "quotations issued in the period", value: pct(decided.filter((q) => q.status === "ACCEPTED").length, decided.length), rows: quoteRows, extra: { accepted: decided.filter((q) => q.status === "ACCEPTED").length, decided: decided.length, issued: issued.length },
      formula: { en: "Accepted ÷ (accepted + declined) of quotations issued in the period. Open quotations are not counted.", ar: "المقبول ÷ (المقبول + المرفوض) من عروض الأسعار الصادرة خلال الفترة. العروض المفتوحة لا تُحسب." } },
    { id: "chairs.utilisation", label: { en: "Chair utilisation", ar: "إشغال الكراسي" }, unit: "PERCENT", basis: "estimate", estimated: true, source: "chair bookings, opening hours", value: pct(bookedMin, perChair * chairs.length), rows: chairRows, extra: { openDays },
      formula: { en: "Booked chair minutes ÷ (active chairs × open days Saturday to Thursday × opening hours). Scheduled time, not measured time.", ar: "دقائق الكراسي المحجوزة ÷ (الكراسي العاملة × أيام العمل من السبت إلى الخميس × ساعات العمل). وقت مجدول وليس مقاساً." } },
    { id: "margin.gross", label: { en: "Gross margin on costed procedures", ar: "هامش الربح الإجمالي للإجراءات المسعّرة تكلفتها" }, unit: "MONEY", basis: "invoice", estimated: margin.estimated, source: "invoice lines, material use, lab case costs", value: margin.grossMarginMinor, completenessBps: completeness, rows: marginRows,
      extra: { grossMarginBps: margin.grossMarginBps, confidence: margin.confidence, revenueAllMinor: revenue, label: margin.label },
      formula: { en: "Invoiced revenue minus recorded material and lab cost, only for lines whose cost is fully known. Not net profit: staff, rent and overheads are not included.", ar: "الإيراد المفوتر ناقص تكلفة المواد والمعمل المسجلة، للبنود المعروفة تكلفتها بالكامل فقط. ليس صافي الربح: لا يشمل الأجور والإيجار والمصاريف." } },
    { id: "claims.outstanding", label: { en: "Insurance claims not yet paid", ar: "مطالبات التأمين غير المسددة" }, unit: "MONEY", basis: "open_items", estimated: true, source: "insurance claims (manual tracking)", value: sum(claimRows), rows: claimRows,
      formula: { en: "Approved amount of approved claims, claimed amount of submitted ones. A claim is not money until it is received.", ar: "المبلغ المعتمد للمطالبات المعتمدة، والمبلغ المطالَب به للمرسلة. المطالبة ليست مالاً قبل استلامه." } },
  ];
  // records in another currency are never converted or added: every figure that leaves one out says so and is not complete
  const otherClaims = claims.length - claimRows.length;
  const excluded: Record<string, [number, number]> = {
    "revenue.booked": [others.filter((r) => inPeriod(r.invoice.issuedAt)).length, booked.length],
    "cash.collected": [others.reduce((a, r) => a + r.invoice.receipts.filter((p) => inPeriod(p.at)).length, 0), cash.length],
    "ar.outstanding": [others.filter((r) => balance(r.invoice) > 0).length, open.length],
    "margin.gross": [others.filter((r) => inPeriod(r.invoice.issuedAt)).reduce((a, r) => a + r.invoice.lines.length, 0), lines.length],
    "claims.outstanding": [otherClaims, claimRows.length],
  };
  for (const metric of m) {
    const [out, kept] = excluded[metric.id] ?? [0, 0]; if (!out) continue;
    metric.completenessBps = Math.min(metric.completenessBps ?? 10_000, Math.floor((kept * 10_000) / (kept + out)));
    metric.notes = [...(metric.notes ?? []), `${out} record(s) in another currency are not included and not converted`];
  }
  return { currency: cur, metrics: m, otherCurrencies, profitability };
}

export function commandCenterApi(op: Op) {
  const PERM = ["dental.billing.view", "dental.admin"];
  const summary = op({ name: "command-center", perm: PERM, snapshot: true }, async (x, i: { from?: string; to?: string }) => {
    const period = parsePeriod(await clinicDay(x), i.from, i.to); const d = await metrics(x, period);
    return { asOf: x.now, freshness: "LIVE_QUERY", period, currency: d.currency, excludedCurrencies: d.otherCurrencies,
      metrics: d.metrics.map(({ rows, ...rest }) => ({ ...rest, rowCount: rows.length, drillDown: `/v1/command-center/metrics/${rest.id}` })), profitability: d.profitability };
  });
  const drill = op({ name: "command-center-drilldown", perm: PERM, audit: true, snapshot: true, entity: "command-center" }, async (x, i: { metricId: string; from?: string; to?: string }) => {
    const period = parsePeriod(await clinicDay(x), i.from, i.to); const d = await metrics(x, period); const m = d.metrics.find((q) => q.id === i.metricId);
    if (!m) throw new DomainError("NOT_FOUND", "metric");
    const { rows, ...rest } = m; return { asOf: x.now, period, currency: d.currency, metric: rest, rows: rows.slice(0, 2000), truncated: rows.length > 2000, rowCount: rows.length };
  });
  return { commandCenter: summary, commandCenterRows: drill };
}
