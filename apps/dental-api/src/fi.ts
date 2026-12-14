import { fiActionCenter, fiActionStore, fiBriefing, fiCommandCenter, fiDetectors, fiMetrics as metricsEngine } from "@kiorly/engines";
import type { fiMetrics, providerHost } from "@kiorly/engines";
import {
  economicsPolicyFromConfig,
  groupEconomics,
  invoiceTotal,
  parseProcedureEconomicsConfig,
  procedureEconomics,
  resolveCompensationMinor,
  revenueLine,
  validateProcedureEconomicsConfig,
  type CostedProcedure,
  type ProcedureEconomicsConfig,
} from "@kiorly/dental-domain";
import type { Claim, DentalConfig, Invoice, TreatmentPlan } from "@kiorly/dental-domain";
import { DomainError } from "@kiorly/vertical-framework";
import { bad, clinicDay, dateOnly, ident, notFound, num, obj, oneOf, str } from "./core.ts";
import type { Ctx, Op, Rec } from "./core.ts";
import { OPEN_WEEKDAYS, needsLabCost, parsePeriod } from "./command-center.ts";
import { PAGE, ROW_LISTS, firstPage, rows } from "./fi-page.ts";
import { addDays, localDate, openDayCount, periodBounds } from "./clinic-time.ts";

/**
 * Dental on the shared Financial Intelligence and Business Action Center (@kiorly/engines 0.22.0). This file supplies the facts from the practice's own tables,
 * maps the session's permissions to the shared ones and enforces the flag; metrics, detectors and the action state machine are the engine's. Record ids only
 * (no patient names or clinical text) in anything handed to the engine. Organisation-wide: Dental has no branch dimension.
 */
export const FI_FLAG = "dental.financial_intelligence";
export const PROCEDURE_ECONOMICS_FLAG = "dental.procedure_economics";
const FLAG_PERM = ["dental.billing.view", "dental.admin"];

type Permission = fiActionCenter.Permission;
/** Default to owner, manager and finance only. */
export function fiPermissions(perms: readonly string[]): Permission[] {
  if (perms.includes("dental.admin")) return ["fi.view", "fi.action.investigate", "fi.action.approve", "fi.action.assign", "fi.action.execute", "fi.action.verify"];
  const out: Permission[] = [];
  if (perms.includes("dental.billing.view") || perms.includes("dental.billing.manage")) out.push("fi.view");
  if (perms.includes("dental.billing.manage")) out.push("fi.action.investigate", "fi.action.assign", "fi.action.execute");
  return out;
}

const tenantSql = (x: Ctx): providerHost.TenantSql => (orgRef, fn) => {
  if (orgRef !== x.orgId) throw new DomainError("FORBIDDEN", "another organisation");
  return fn(((sql: string, params?: unknown[]) => x.c.query(sql, params as unknown[])) as never);
};

interface Source { currency: string; tz: string; invoices: (Rec & { invoice: Invoice })[]; plans: TreatmentPlan[]; costByItem: Map<string, number | null>; costLines: { id: string; on: string; minor: number | null; currency: string }[]; prices?: { currency: string; pricesMinor: Record<string, number>; since: string } }

async function source(x: Ctx): Promise<Source> {
  const invoices = (await x.c.query("select id, patient_ref, plan_id, invoice from invoices where org_id=$1 and status='ISSUED' order by number", [x.orgId])).rows as Source["invoices"];
  const plans = (await x.c.query("select plan from plans where org_id=$1", [x.orgId])).rows.map((r) => r.plan as TreatmentPlan);
  const mats = (await x.c.query("select id, plan_id, item_id, qty, unit_cost_minor, currency, used_at as at from material_usages where org_id=$1", [x.orgId])).rows;
  const labs = (await x.c.query("select id, plan_id, item_id, cost_minor, currency, recorded_at as at from case_costs where org_id=$1", [x.orgId])).rows;
  const { currency, timezone: tz } = await x.cfg();
  const costByItem = new Map<string, number | null>(); const costLines: Source["costLines"] = [];
  const add = (r: Rec, kind: string, minor: number | null) => {
    costLines.push({ id: `${kind}:${r.id}`, on: localDate((r.at as Date).toISOString(), tz), minor, currency: (r.currency as string | null) ?? "" });
    if (r.plan_id && r.item_id) { const k = `${r.plan_id}:${r.item_id}`; const prev = costByItem.has(k) ? costByItem.get(k)! : 0; costByItem.set(k, prev === null || minor === null || r.currency !== currency ? null : prev + minor); } // an amount in another currency makes the item's cost unknown, never part of the sum
  };
  for (const m of mats) add(m as Rec, "material", m.unit_cost_minor === null ? null : Number(m.unit_cost_minor) * m.qty);
  for (const l of labs) add(l as Rec, "case-cost", Number(l.cost_minor));
  const labPriced = new Set(labs.map((l) => `${l.plan_id}:${l.item_id}`));
  for (const p of plans) for (const it of p.items) if (needsLabCost(it.procedureCode) && !labPriced.has(`${p.id}:${it.id}`) && costByItem.has(`${p.id}:${it.id}`)) costByItem.set(`${p.id}:${it.id}`, null);
  const fee = (await x.c.query("select value, created_at from config where org_id=$1 and key='price_list' order by version desc limit 1", [x.orgId])).rows[0] as Rec | undefined;
  return { currency, tz, invoices, plans, costByItem, costLines, ...(fee ? { prices: { ...(fee.value as { currency: string; pricesMinor: Record<string, number> }), since: (fee.created_at as Date).toISOString() } } : {}) };
}

const detectorThresholds = (c: DentalConfig): fiDetectors.Thresholds => c.detection ?? {};

export function dentalFiAdapter(x: Ctx): fiCommandCenter.FiAdapter {
  let cached: Promise<Source> | undefined; const load = () => (cached ??= source(x));
  return {
    product: "dental",
    async facts(scope) {
      const s = await load(); const day = (iso: string) => localDate(iso, s.tz); const facts: fiMetrics.FiFact[] = []; const inside = (d: string) => d >= scope.from && d <= scope.to;
      const add = (kind: fiMetrics.FactKind, amountMinor: number, currency: string, occurredOn: string, sourceType: string, sourceId: string) => { if (amountMinor > 0) facts.push({ kind, amountMinor, currency, orgRef: x.orgId, occurredOn, sourceType, sourceId }); };
      for (const r of s.invoices) {
        const inv = r.invoice; const issued = day(inv.issuedAt!);
        if (inside(issued)) { add("REVENUE_BOOKED", inv.lines.reduce((a, l) => a + l.qty * l.unitMinor, 0), inv.currency, issued, "invoice", r.id); add("DISCOUNT", inv.lines.reduce((a, l) => a + l.discountMinor, 0), inv.currency, issued, "invoice", r.id); }
        for (const p of inv.receipts) if (inside(day(p.at))) add(p.kind === "PAYMENT" ? "PAYMENT_COLLECTED" : "REFUND", p.amountMinor, inv.currency, day(p.at), "receipt", `${r.id}:${p.id}`);
        // balance snapshot as of the end of the period: only receipts known by then
        if (issued <= scope.to) add("RECEIVABLE_OPEN", invoiceTotal(inv) - (inv.writeOffs ?? []).filter((w) => day(w.at) <= scope.to).reduce((a, w) => a + w.amountMinor, 0) - inv.receipts.filter((p) => day(p.at) <= scope.to).reduce((a, p) => a + (p.kind === "PAYMENT" ? p.amountMinor : -p.amountMinor), 0), inv.currency, scope.to, "invoice", r.id);
      }
      const costs = s.costLines.filter((c) => inside(c.on)); const known = costs.filter((c) => c.minor !== null);
      for (const c of known) add("DIRECT_COST", c.minor!, c.currency, c.on, "cost", c.id);
      // a record in another currency is not converted: its kind is not complete, and the share that was counted is stated
      const asOf = x.now; const share = (kind: fiMetrics.FactKind) => { const all = facts.filter((f) => f.kind === kind); const kept = all.filter((f) => f.currency === scope.currency).length; return kept === all.length ? { status: "complete" as const, asOf } : { status: "partial" as const, asOf, knownBps: Math.floor((kept * 10_000) / all.length) }; };
      const usable = known.filter((c) => c.currency === scope.currency).length;
      return { facts, coverage: { REVENUE_BOOKED: share("REVENUE_BOOKED"), DISCOUNT: share("DISCOUNT"), PAYMENT_COLLECTED: share("PAYMENT_COLLECTED"), REFUND: share("REFUND"), RECEIVABLE_OPEN: share("RECEIVABLE_OPEN"),
        // only materials used and outside lab prices are recorded: never "every direct cost"
        DIRECT_COST: { status: "partial" as const, asOf, knownBps: costs.length ? Math.floor((usable * 10_000) / costs.length) : 0 } } };
    },
    async detectorInput(scope) {
      const s = await load(); const day = (iso: string) => localDate(iso, s.tz); const range = periodBounds(scope.from, scope.to, s.tz); const inside = (d: string) => d >= scope.from && d <= scope.to; const cur = scope.currency;
      const invoiced = new Map<string, string>(); for (const r of s.invoices) if (r.plan_id) for (const l of r.invoice.lines) if (l.itemId) invoiced.set(`${r.plan_id}:${l.itemId}`, r.id);
      const quotes = new Map<string, number>((await x.c.query("select plan_id, lines from quotations where org_id=$1 and status='ACCEPTED' and currency=$2", [x.orgId, cur])).rows.flatMap((q) => (q.lines as { itemId: string; totalMinor: number; unitMinor: number }[]).map((l) => [`${q.plan_id}:${l.itemId}`, l.unitMinor] as const)));
      const price = (code: string) => (s.prices?.currency === cur ? s.prices.pricesMinor[code] ?? null : null);

      // performed work: only items whose completion date is recorded
      const performedServices = s.plans.flatMap((p) => p.items.filter((i) => i.status === "DONE" && i.doneAt && inside(day(i.doneAt))).map((i) => ({ ref: { sourceType: "plan-item", sourceId: `${p.id}:${i.id}` }, serviceCode: i.procedureCode, performedOn: day(i.doneAt!), ...(invoiced.has(`${p.id}:${i.id}`) ? { invoiceRef: invoiced.get(`${p.id}:${i.id}`)! } : {}), expectedPriceMinor: price(i.procedureCode) })));

      const billedLines: NonNullable<fiDetectors.DetectorInput["billedLines"]> = []; const econ = new Map<string, { revenue: number; volume: number; cost: number | null }>();
      for (const r of s.invoices) { const inv = r.invoice; if (inv.currency !== cur || !inside(day(inv.issuedAt!))) continue;
        for (const l of inv.lines) {
          const key = l.itemId && r.plan_id ? `${r.plan_id}:${l.itemId}` : "";
          // a list price changed after the invoice says nothing about what the list was then: no judgement rather than a false mismatch
          const list = s.prices && s.prices.since <= inv.issuedAt! ? price(l.code) : null;
          billedLines.push({ ref: { sourceType: "invoice-line", sourceId: `${r.id}:${l.id}` }, serviceCode: l.code, billedMinor: l.unitMinor, listPriceMinor: list, approvedOverride: quotes.get(key) === l.unitMinor });
          const cost = key && s.costByItem.has(key) ? s.costByItem.get(key)! : null;
          const e = econ.get(l.code) ?? { revenue: 0, volume: 0, cost: 0 };
          if (cost !== null) { e.revenue += l.qty * l.unitMinor - l.discountMinor; e.volume += 1; e.cost = (e.cost ?? 0) + cost; econ.set(l.code, e); } // only lines whose cost is recorded
        } }
      const serviceEconomics = [...econ].map(([code, e]) => ({ ref: { sourceType: "procedure", sourceId: code }, serviceCode: code, priceMinor: Math.round(e.revenue / e.volume), directCostMinor: Math.round((e.cost ?? 0) / e.volume), volume: e.volume }));

      const claims = (await x.c.query("select id, claim from claims where org_id=$1", [x.orgId])).rows.map((r) => ({ id: r.id as string, c: r.claim as Claim })).filter((r) => r.c.currency === cur)
        .map(({ id, c }) => ({ ref: { sourceType: "claim", sourceId: id }, amountMinor: c.approvedMinor ?? c.claimedMinor, state: (c.state.state === "DRAFT" ? "DRAFT" : c.state.state === "PAID" ? "PAID" : c.state.state === "DENIED" ? "REJECTED" : "SUBMITTED") as "DRAFT" | "SUBMITTED" | "PAID" | "REJECTED" }));

      const lots = (await x.c.query("select l.id, l.name, l.manufacturer, l.reference, l.unit_cost_minor, l.currency, l.expiry, l.created_at, l.qty_received - coalesce((select sum(qty) from material_usages u where u.org_id=l.org_id and u.lot_id=l.id),0)::int remaining from material_lots l where l.org_id=$1 order by l.created_at, l.id", [x.orgId])).rows;
      const supplierPrices: NonNullable<fiDetectors.DetectorInput["supplierPrices"]> = []; const lastUnit = new Map<string, number>();
      for (const l of lots) { if (l.unit_cost_minor === null || l.currency !== cur) continue; const key = `${l.manufacturer}|${l.reference}`; const prior = lastUnit.get(key);
        if (prior !== undefined && inside(day((l.created_at as Date).toISOString()))) supplierPrices.push({ ref: { sourceType: "material-lot", sourceId: l.id }, itemRef: l.reference, priorUnitMinor: prior, unitMinor: Number(l.unit_cost_minor) });
        lastUnit.set(key, Number(l.unit_cost_minor)); }
      const inventoryAdjustments = lots.filter((l) => l.expiry && l.remaining > 0 && inside(dateOnly(l.expiry as Date)) && dateOnly(l.expiry as Date) < day(x.now))
        .map((l) => ({ ref: { sourceType: "material-lot", sourceId: l.id as string }, itemRef: l.reference as string, quantity: -(l.remaining as number), reason: "EXPIRED", unitCostMinor: l.unit_cost_minor === null || l.currency !== cur ? null : Number(l.unit_cost_minor) }));

      const cfg = await x.cfg(); const openDays = openDayCount(scope.from, scope.to, OPEN_WEEKDAYS);
      const available = openDays * Math.max(0, cfg.dayEndHour - cfg.dayStartHour) * 60;
      const resources = (await x.c.query("select c.id, coalesce((select sum(extract(epoch from (b.ends_at-b.starts_at))/60) from chair_bookings b where b.org_id=c.org_id and b.chair_id=c.id and b.active and b.starts_at >= $2 and b.starts_at < $3),0)::float m from chairs c where c.org_id=$1 and c.status='ACTIVE'", [x.orgId, range.start, range.end])).rows
        .map((r) => ({ ref: { sourceType: "chair", sourceId: r.id as string }, resourceRef: r.id as string, availableMinutes: available, usedMinutes: Math.round(r.m as number) }));
      // discounts (no discount limit is configured), unallocated payments and per-payment refunds are not recorded by Dental: left out, shown as "not checked"
      return { performedServices, billedLines, serviceEconomics, claims, supplierPrices, inventoryAdjustments, resources };
    },
    async actions(scope) { return new fiActionStore.PgActionStore(tenantSql(x)).list(scope.orgRef); },
  };
}

const ERR: Record<fiActionCenter.ActionErrorCode, string> = { NOT_FOUND: "NOT_FOUND", ILLEGAL_TRANSITION: "INVALID_TRANSITION", FORBIDDEN: "FORBIDDEN", WRONG_ORGANISATION: "FORBIDDEN", WRONG_BRANCH: "FORBIDDEN", MAKER_CANNOT_CHECK: "FORBIDDEN", NOT_ASSIGNEE: "FORBIDDEN", EXECUTOR_CANNOT_VERIFY: "FORBIDDEN", EVIDENCE_REQUIRED: "BAD_REQUEST", REASON_REQUIRED: "REASON_REQUIRED", CURRENCY_MISMATCH: "BAD_REQUEST", VERSION_CONFLICT: "VERSION_CONFLICT" };

async function nextProcedureEconomicsVersion(c: Ctx["c"], orgId: string): Promise<number> {
  await c.query("select pg_advisory_xact_lock(hashtext($1))", [`config:${orgId}:procedure_economics:ORGANIZATION`]);
  return ((await c.query("select coalesce(max(version),0)::int v from config where org_id=$1 and key='procedure_economics' and layer='ORGANIZATION'", [orgId])).rows[0].v as number) + 1;
}

export async function procedureEconomicsConfigOf(x: Ctx): Promise<{ config: ProcedureEconomicsConfig; version: number }> {
  const r = await x.c.query("select value, version from config where org_id=$1 and key='procedure_economics' order by version desc limit 1", [x.orgId]);
  return { config: parseProcedureEconomicsConfig(r.rows[0]?.value), version: (r.rows[0]?.version as number | undefined) ?? 0 };
}

const procedureEconomicsGate = (x: Ctx) => {
  if (!x.flags.has(FI_FLAG)) throw notFound("financial intelligence");
  if (!x.flags.has(PROCEDURE_ECONOMICS_FLAG)) throw notFound("procedure economics");
};

/** Rules whose result the practice's own records can show. For these the figure typed by a person is ignored: money is what was actually invoiced or paid. */
async function measuredFromRecords(x: Ctx, item: fiActionCenter.ActionItem, currency: string): Promise<{ method: string; observedMinor: number; sources: fiActionCenter.Measurement["sources"] } | null> {
  const ids = (type: string) => item.evidence.filter((e) => e.sourceType === type).map((e) => e.sourceId);
  if (item.ruleId === "UNBILLED_SERVICE") {
    const wanted = new Set(ids("plan-item")); let total = 0; const sources: fiActionCenter.Measurement["sources"] = [];
    for (const r of (await x.c.query("select id, plan_id, invoice from invoices where org_id=$1 and status='ISSUED' and plan_id is not null", [x.orgId])).rows) {
      const inv = r.invoice as Invoice; if (inv.currency !== currency) continue;
      for (const l of inv.lines) if (l.itemId && wanted.has(`${r.plan_id}:${l.itemId}`)) { total += l.qty * l.unitMinor - l.discountMinor; sources.push({ sourceType: "invoice-line", sourceId: `${r.id}:${l.id}` }); }
    }
    return { method: "issued invoice lines for the completed items (read from the records)", observedMinor: total, sources };
  }
  if (item.ruleId === "CLAIM_LATE") {
    const rows = (await x.c.query("select id, claim from claims where org_id=$1 and id = any($2)", [x.orgId, ids("claim")])).rows.filter((r) => (r.claim as Claim).currency === currency);
    return { method: "amounts the payer has settled on these claims (read from the records)", observedMinor: rows.reduce((a, r) => a + ((r.claim as Claim).paidMinor ?? 0), 0), sources: rows.map((r) => ({ sourceType: "claim", sourceId: r.id as string })) };
  }
  return null;
}

export function financialIntelligenceApi(op: Op) {
  /** OFF means the feature does not exist, for reads too. */
  const gate = (x: Ctx) => { if (!x.flags.has(FI_FLAG)) throw notFound("financial intelligence"); };
  const viewer = (x: Ctx) => ({ orgRef: x.orgId, permissions: fiPermissions(x.p.permissions) });
  const scopeOf = async (x: Ctx, i: Rec) => { const p = parsePeriod(await clinicDay(x), i.from as string | undefined, i.to as string | undefined); return { orgRef: x.orgId, currency: (await x.cfg()).currency, ...p }; };

  const centerOf = async (x: Ctx, i: Rec) => fiCommandCenter.buildCommandCenter(dentalFiAdapter(x), viewer(x), await scopeOf(x, i), i.locale === "ar" ? "ar" : "en", detectorThresholds(await x.cfg()));
  const commandCenter = op({ name: "fi-command-center", perm: FLAG_PERM, audit: true, snapshot: true, entity: "financial-intelligence" }, async (x, i: Rec) => {
    gate(x); return { asOf: x.now, ...firstPage(await centerOf(x, i)) };
  });
  /** The rest of a list the command center cut to its first page, read from the records as they are now (`asOf` says when). */
  const centerRows = op({ name: "fi-command-center-rows", perm: FLAG_PERM, audit: true, snapshot: true, entity: "financial-intelligence" }, async (x, i: Rec) => {
    gate(x); const list = oneOf(i.list, "list", ROW_LISTS); const int = (v: unknown, name: string, d: number, max: number) => { if (v === undefined || v === null) return d; const n = Number(v); if (!Number.isInteger(n) || n < 0 || n > max) throw bad(`${name} is a whole number from 0 to ${max}`); return n; };
    const page = rows(await centerOf(x, i), list, String(i.id ?? ""), int(i.offset, "offset", 0, 10_000_000), int(i.limit, "limit", PAGE.sources, 500) || PAGE.sources);
    if (!page) throw notFound(list === "sources" ? "metric" : "finding");
    return { asOf: x.now, ...page };
  });
  /** The product's detection job, run on demand (Dental has no scheduler): idempotent per finding; overdue actions are escalated once a day. */
  const detect = op({ name: "fi-detect", perm: ["dental.admin", "dental.billing.manage"], write: true, entity: "financial-intelligence" }, async (x, i: Rec) => {
    gate(x); const scope = await scopeOf(x, i); const store = new fiActionStore.PgActionStore(tenantSql(x));
    const r = fiDetectors.runDetectors({ orgRef: x.orgId, currency: scope.currency, asOf: scope.to }, await dentalFiAdapter(x).detectorInput(scope), detectorThresholds(await x.cfg()));
    let created = 0, reopened = 0;
    for (const f of r.findings) { const o = await store.detect(x.orgId, f, { id: `fi-${globalThis.crypto.randomUUID()}`, now: x.now }); if (o.created) created++; if (o.reopened) reopened++; }
    return { found: r.findings.length, created, reopened, escalated: await store.escalateOverdue(x.orgId, x.now), notChecked: r.notChecked, skipped: r.skipped.length };
  });
  const actions = op({ name: "fi-actions", perm: FLAG_PERM }, async (x) => { gate(x); return { actions: await new fiActionStore.PgActionStore(tenantSql(x)).list(x.orgId) }; });
  const events = op({ name: "fi-action-events", perm: FLAG_PERM }, async (x, i: { actionId: string }) => {
    gate(x); const store = new fiActionStore.PgActionStore(tenantSql(x));
    if (!(await store.get(x.orgId, i.actionId))) throw notFound("action");
    return { events: await store.events(x.orgId, i.actionId) };
  });
  const command = op({ name: "fi-action-command", perm: ["dental.admin", "dental.billing.manage"], write: true, entity: "financial-intelligence" }, async (x, i: Rec) => {
    gate(x); const id = str(i.actionId, "actionId", 80); const c = obj(i.command, "command");
    const type = oneOf(c.type, "command.type", ["investigate", "analyze", "recommend", "approve", "assign", "start", "complete", "measure", "verify", "dismiss", "reopen", "compensate"] as const);
    if (!Number.isInteger(i.expectedVersion)) throw bad("expectedVersion is required");
    const store = new fiActionStore.PgActionStore(tenantSql(x)); const item = await store.get(x.orgId, id); if (!item) throw notFound("action");
    const list = (v: unknown, name: string) => { if (!Array.isArray(v) || !v.length || v.length > 20) throw bad(`${name}: 1 to 20 entries`); return v.map((s) => str(s, name, 300)); };
    const currency = (await x.cfg()).currency;
    const recorded = type === "measure" ? await measuredFromRecords(x, item, currency) : null;
    if (recorded && !recorded.observedMinor) throw bad("the records do not show a result yet: nothing is invoiced or settled for these items");
    // evidence is never taken from the caller: it is the records the finding was raised on
    const cmd: fiActionCenter.Command = type === "analyze" ? { type, facts: list(c.facts, "facts"), causes: list(c.causes, "causes") }
      : type === "recommend" ? { type, recommendation: str(c.recommendation, "recommendation", 500) }
      : type === "assign" ? { type, assigneeId: ident(c.assigneeId, "assigneeId"), ...(c.dueAt ? { dueAt: new Date(str(c.dueAt, "dueAt", 40)).toISOString() } : {}) }
      : type === "complete" ? { type, evidence: item.evidence }
      : type === "measure" && recorded ? { type, measurement: { method: recorded.method, direction: "INCREASE", baselineMinor: 0, observedMinor: recorded.observedMinor, currency, sources: recorded.sources } }
      : type === "measure" ? { type, measurement: { method: `Entered by a person, not computed from records: ${str(c.method, "method", 240)}`, direction: oneOf(c.direction ?? "INCREASE", "direction", ["INCREASE", "DECREASE"] as const), baselineMinor: minor(c.baselineMinor, "baselineMinor"), observedMinor: minor(c.observedMinor, "observedMinor"), currency, sources: item.evidence } }
      : type === "dismiss" || type === "reopen" ? { type, reason: str(c.reason, "reason", 300) }
      : type === "compensate" ? { type, reason: str(c.reason, "reason", 300), compensation: str(c.compensation, "compensation", 300) }
      : { type };
    try { return await store.run(x.orgId, id, cmd, { id: x.p.userId, orgRef: x.orgId, permissions: fiPermissions(x.p.permissions) }, x.now, i.expectedVersion as number); }
    catch (e) { if (e instanceof fiActionCenter.ActionError) throw new DomainError(ERR[e.code], e.message); throw e; }
  });
  /** The daily (yesterday) or weekly (last seven days) briefing, on screen only. Sending needs the fi.briefing.* templates in the shared catalogue and hub; nothing is queued here. */
  const briefing = op({ name: "fi-briefing", perm: FLAG_PERM, audit: true, snapshot: true, entity: "financial-intelligence" }, async (x, i: Rec) => {
    gate(x); const cadence = oneOf(i.cadence ?? "daily", "cadence", ["daily", "weekly"] as const); const locale = i.locale === "ar" ? "ar" : "en";
    const to = addDays(await clinicDay(x), -1); const scope = { orgRef: x.orgId, currency: (await x.cfg()).currency, from: cadence === "daily" ? to : addDays(to, -6), to };
    const adapter = dentalFiAdapter(x); fiCommandCenter.authorise(viewer(x), scope);
    const data = await adapter.facts(scope); const found = fiDetectors.runDetectors({ orgRef: x.orgId, currency: scope.currency, asOf: scope.to }, await adapter.detectorInput(scope), detectorThresholds(await x.cfg()));
    const b = fiBriefing.buildBriefing({ cadence, locale, scope, metrics: metricsEngine.computeMetrics(scope, data.facts, data.coverage), findings: found.findings.map((q) => (locale === "ar" ? { ...q, ...q.ar } : q)), actions: await adapter.actions(scope) });
    return { ...b, sending: { available: false, reason: "TEMPLATE_NOT_REGISTERED" } };
  });
  const procedureEconConfigGet = op({ name: "fi-procedure-economics-config-get", perm: ["dental.admin", ...FLAG_PERM], audit: true, snapshot: true, entity: "financial-intelligence" }, async (x) => {
    procedureEconomicsGate(x);
    const { config, version } = await procedureEconomicsConfigOf(x);
    return { ...config, version };
  });
  const procedureEconConfigSet = op({ name: "fi-procedure-economics-config-set", perm: ["dental.admin"], write: true, entity: "procedure-economics-config" }, async (x, i: Rec) => {
    procedureEconomicsGate(x);
    const merged = { ...(await procedureEconomicsConfigOf(x)).config };
    if (i.chairCostPerMinuteMinor !== undefined) {
      if (i.chairCostPerMinuteMinor !== null && !Number.isSafeInteger(i.chairCostPerMinuteMinor)) throw bad("chairCostPerMinuteMinor is null or a whole number of minor units");
      merged.chairCostPerMinuteMinor = i.chairCostPerMinuteMinor as number | null;
    }
    if (i.minGapMinutes !== undefined) merged.minGapMinutes = num(i.minGapMinutes, "minGapMinutes");
    if (i.compensationRules !== undefined) merged.compensationRules = parseProcedureEconomicsConfig({ compensationRules: i.compensationRules }).compensationRules;
    const issues = validateProcedureEconomicsConfig(merged);
    if (issues.length) throw new DomainError("CONFIG_INVALID", issues.join("; "));
    const reason = str(i.reason, "reason", 300);
    const version = await nextProcedureEconomicsVersion(x.c, x.orgId);
    await x.c.query("insert into config(org_id,key,layer,version,value,created_by,reason) values($1,'procedure_economics','ORGANIZATION',$2,$3,$4,$5)", [x.orgId, version, JSON.stringify(merged), x.p.userId, reason]);
    return { id: "procedure_economics", version, ...merged };
  });
  const procedureEcon = op({ name: "fi-procedure-economics", perm: FLAG_PERM, audit: true, snapshot: true, entity: "financial-intelligence" }, async (x, i: Rec) => {
    procedureEconomicsGate(x);
    const by = oneOf(i.by ?? "code", "by", ["code", "practitionerId", "chairId"] as const);
    const { config: pe } = await procedureEconomicsConfigOf(x);
    const policy = economicsPolicyFromConfig(pe);
    const plans = (await x.c.query("select plan from plans where org_id=$1", [x.orgId])).rows.map((r) => r.plan as TreatmentPlan);
    const quotes = await x.c.query("select plan_id, version, status, lines from quotations where org_id=$1 order by plan_id, version", [x.orgId]);
    const quoteByItem = new Map<string, CostedProcedure["quotedMinor"]>();
    for (const q of quotes.rows) {
      const key = `${q.plan_id}`;
      for (const l of q.lines as { itemId: string; totalMinor: number }[]) {
        const k = `${key}:${l.itemId}`;
        const cur = quoteByItem.get(k) ?? [];
        cur.push({ quotationId: `${q.plan_id}:v${q.version}`, netMinor: l.totalMinor, status: q.status as "ACCEPTED" });
        quoteByItem.set(k, cur);
      }
    }
    const mats = await x.c.query("select plan_id, item_id, qty, unit_cost_minor, currency from material_usages where org_id=$1", [x.orgId]);
    const matCost = new Map<string, number | null>();
    const cur = (await x.cfg()).currency;
    for (const m of mats.rows) {
      const k = `${m.plan_id}:${m.item_id}`;
      const add = m.unit_cost_minor === null || m.currency !== cur ? null : Number(m.unit_cost_minor) * Number(m.qty);
      const prev = matCost.has(k) ? matCost.get(k)! : 0;
      matCost.set(k, add === null || prev === null ? null : prev + add);
    }
    const labs = await x.c.query("select plan_id, item_id, cost_minor, currency from case_costs where org_id=$1", [x.orgId]);
    const labCost = new Map<string, number | null>(labs.rows.map((l) => [`${l.plan_id}:${l.item_id}`, l.cost_minor === null || l.currency !== cur ? null : Number(l.cost_minor)]));
    const rows: Array<{ p: CostedProcedure; e: ReturnType<typeof procedureEconomics> }> = [];
    for (const plan of plans) {
      for (const it of plan.items) {
        const k = `${plan.id}:${it.id}`;
        const quotedMinor = quoteByItem.get(k) ?? [];
        const revenue = revenueLine(quotedMinor);
        const practitionerId = "unassigned";
        const cp: CostedProcedure = {
          itemId: it.id, code: it.procedureCode, practitionerId, chairId: "unassigned",
          completed: it.status === "DONE",
          quotedMinor,
          materialsMinor: matCost.has(k) ? matCost.get(k)! : (it.status === "DONE" ? null : 0),
          labMinor: labCost.has(k) ? labCost.get(k)! : null,
          chairMinutes: it.sessionsPlanned ? it.sessionsPlanned * 30 : null,
          compensationMinor: it.status === "DONE" ? resolveCompensationMinor(it.procedureCode, practitionerId, revenue, pe.compensationRules) : null,
        };
        rows.push({ p: cp, e: procedureEconomics(cp, policy) });
      }
    }
    return { policy, config: { chairCostPerMinuteMinor: pe.chairCostPerMinuteMinor, minGapMinutes: pe.minGapMinutes, ruleCount: pe.compensationRules.length }, by, groups: groupEconomics(rows, by), procedures: rows.map(({ e }) => e) };
  });

  return {
    fiBriefing: briefing, fiCommandCenter: commandCenter, fiCommandCenterRows: centerRows, fiDetect: detect, fiActions: actions, fiActionEvents: events, fiActionCommand: command,
    fiProcedureEconomics: procedureEcon, fiProcedureEconomicsConfigGet: procedureEconConfigGet, fiProcedureEconomicsConfigSet: procedureEconConfigSet,
  };
}
const minor = (v: unknown, name: string) => { if (!Number.isSafeInteger(v) || (v as number) < 0) throw bad(`${name} is a whole number of minor units`); return v as number; };
