// ADR-113 posting map for Dental (management accounting). It maps the records Dental already holds to balanced entries when read: nothing is stored,
// the existing ledger_entries are untouched, and nothing is restated. Off until a cut-over date is configured.
import type { Invoice, RevenueDeliveryRule, TreatmentPlan } from "@kiorly/dental-domain";
import { lineTotal } from "@kiorly/dental-domain";
import { bad } from "./core.ts";
import type { Op, Rec } from "./core.ts";
import { localDate } from "./clinic-time.ts";

export type Account = "RECEIVABLE" | "REVENUE" | "CUSTOMER_DEPOSITS" | "CASH" | "BANK" | "BAD_DEBT" | "REFUNDS_AND_RETURNS" | "REFUNDS_PAYABLE";
export type AccrualEvent = "DELIVERY" | "DEPOSIT" | "DEPOSIT_APPLIED" | "COLLECTION" | "WRITE_OFF" | "REFUND_APPROVED" | "REFUND_PAID";
export interface Entry { key: string; at: string; event: AccrualEvent; debit: Account; credit: Account; amountMinor: number; currency: string; invoiceId: string }
export interface Mapped { entries: Entry[]; awaiting: { notCompleted: number; notCompletedMinor: number; noCompletionRecord: number; noCompletionRecordMinor: number } }

/**
 * One invoice to its entries, in time order. `doneAt` is when each plan item was marked completed. Money received before delivery is a deposit; delivery
 * applies it; collecting never creates revenue. A refund comes out of any unapplied deposit first, the rest reduces revenue.
 */
export function mapInvoice(inv: Invoice, doneAt: ReadonlyMap<string, { done: boolean; at?: string }>, rule: RevenueDeliveryRule): Mapped {
  const awaiting = { notCompleted: 0, notCompletedMinor: 0, noCompletionRecord: 0, noCompletionRecordMinor: 0 };
  const out: Entry[] = [];
  if (inv.status === "DRAFT") return { entries: out, awaiting };
  type Step = { at: string; order: number; run(): void };
  const steps: Step[] = []; let receivable = 0, deposits = 0;
  const post = (key: string, at: string, event: AccrualEvent, debit: Account, credit: Account, amountMinor: number) => {
    if (amountMinor > 0) out.push({ key, at, event, debit, credit, amountMinor, currency: inv.currency, invoiceId: inv.id });
  };
  // a void invoice delivers nothing; the money that moved on it still shows (it was refunded before the void)
  if (inv.status === "ISSUED") for (const l of inv.lines) {
    const amount = lineTotal(l); let at: string | undefined;
    if (rule === "INVOICE_ISSUED") at = inv.issuedAt;
    else {
      const item = l.itemId ? doneAt.get(l.itemId) : undefined;
      if (!item) { awaiting.noCompletionRecord += 1; awaiting.noCompletionRecordMinor += amount; continue; }
      if (!item.done) { awaiting.notCompleted += 1; awaiting.notCompletedMinor += amount; continue; }
      if (!item.at) { awaiting.noCompletionRecord += 1; awaiting.noCompletionRecordMinor += amount; continue; }
      at = item.at;
    }
    steps.push({ at: at!, order: 0, run: () => {
      post(`delivery:${inv.id}:${l.id}`, at!, "DELIVERY", "RECEIVABLE", "REVENUE", amount); receivable += amount;
      const used = Math.min(deposits, receivable); post(`deposit-applied:${inv.id}:${l.id}`, at!, "DEPOSIT_APPLIED", "CUSTOMER_DEPOSITS", "RECEIVABLE", used); deposits -= used; receivable -= used;
    } });
  }
  for (const r of inv.receipts) steps.push({ at: r.at, order: 1, run: () => {
    const money: Account = r.method === "CASH" ? "CASH" : "BANK";
    if (r.kind === "PAYMENT") {
      const settles = Math.min(r.amountMinor, receivable);
      post(`collection:${inv.id}:${r.id}`, r.at, "COLLECTION", money, "RECEIVABLE", settles); receivable -= settles;
      post(`deposit:${inv.id}:${r.id}`, r.at, "DEPOSIT", money, "CUSTOMER_DEPOSITS", r.amountMinor - settles); deposits += r.amountMinor - settles;
    } else {
      const fromDeposit = Math.min(r.amountMinor, deposits); deposits -= fromDeposit;
      post(`refund-deposit:${inv.id}:${r.id}`, r.at, "REFUND_APPROVED", "CUSTOMER_DEPOSITS", "REFUNDS_PAYABLE", fromDeposit);
      post(`refund-revenue:${inv.id}:${r.id}`, r.at, "REFUND_APPROVED", "REFUNDS_AND_RETURNS", "REFUNDS_PAYABLE", r.amountMinor - fromDeposit);
      post(`refund-paid:${inv.id}:${r.id}`, r.at, "REFUND_PAID", "REFUNDS_PAYABLE", money, r.amountMinor);
    }
  } });
  for (const w of inv.writeOffs ?? []) steps.push({ at: w.at, order: 2, run: () => {
    const amount = Math.min(w.amountMinor, receivable); post(`write-off:${inv.id}:${w.id}`, w.at, "WRITE_OFF", "BAD_DEBT", "RECEIVABLE", amount); receivable -= amount; // nothing delivered, nothing to write off
  } });
  steps.sort((a, b) => Date.parse(a.at) - Date.parse(b.at) || a.order - b.order);
  for (const s of steps) s.run();
  return { entries: out, awaiting };
}

export function accountingApi(op: Op) {
  const accrual = op({ name: "accrual-view", perm: ["dental.billing.view"], snapshot: true }, async (x, i: { from?: string; to?: string; offset?: string; limit?: string }) => {
    const cfg = await x.cfg(); const rule = cfg.revenueDeliveryRule;
    const head = { basis: "accrual" as const, deliveryRule: rule, deliveryRuleConfirmed: rule === "PROCEDURE_MARKED_COMPLETED", cutOverDate: cfg.accrualCutOverDate ?? null };
    if (!cfg.accrualCutOverDate) return { ...head, enabled: false as const };
    const day = (v: string | undefined, d: string) => { if (v === undefined) return d; if (!/^\d{4}-\d{2}-\d{2}$/.test(v)) throw bad("dates are YYYY-MM-DD"); return v; };
    const asked = day(i.from, cfg.accrualCutOverDate); const from = asked > cfg.accrualCutOverDate ? asked : cfg.accrualCutOverDate; const to = day(i.to, localDate(x.now, cfg.timezone));
    const offset = Math.max(0, Math.floor(Number(i.offset ?? 0)) || 0); const limit = Math.min(500, Math.max(1, Math.floor(Number(i.limit ?? 100)) || 100));
    const done = new Map<string, Map<string, { done: boolean; at?: string }>>();
    for (const r of (await x.c.query("select id, plan from plans where org_id=$1 and id in (select plan_id from invoices where org_id=$1 and plan_id is not null)", [x.orgId])).rows as Rec[])
      done.set(r.id, new Map((r.plan as TreatmentPlan).items.map((n) => [n.id, { done: n.status === "DONE", ...((n as { doneAt?: string }).doneAt ? { at: (n as { doneAt?: string }).doneAt! } : {}) }])));
    const entries: Entry[] = []; const awaiting = { notCompleted: 0, notCompletedMinor: {} as Record<string, number>, noCompletionRecord: 0, noCompletionRecordMinor: {} as Record<string, number> };
    for (const r of (await x.c.query("select plan_id, invoice from invoices where org_id=$1 and status<>'DRAFT' order by id", [x.orgId])).rows as Rec[]) {
      const inv = r.invoice as Invoice; const m = mapInvoice(inv, done.get(r.plan_id) ?? new Map(), rule);
      entries.push(...m.entries.filter((e) => { const d = localDate(e.at, cfg.timezone); return d >= from && d <= to; }));
      for (const k of ["notCompleted", "noCompletionRecord"] as const) { awaiting[k] += m.awaiting[k]; const v = m.awaiting[`${k}Minor`]; if (v) awaiting[`${k}Minor`][inv.currency] = (awaiting[`${k}Minor`][inv.currency] ?? 0) + v; }
    }
    entries.sort((a, b) => Date.parse(a.at) - Date.parse(b.at) || (a.key < b.key ? -1 : a.key > b.key ? 1 : 0));
    const totals: Record<string, Record<string, { debitMinor: number; creditMinor: number }>> = {};
    for (const e of entries) { const c = (totals[e.currency] ??= {}); (c[e.debit] ??= { debitMinor: 0, creditMinor: 0 }).debitMinor += e.amountMinor; (c[e.credit] ??= { debitMinor: 0, creditMinor: 0 }).creditMinor += e.amountMinor; }
    return { ...head, enabled: true as const, from, to, totals, awaitingDelivery: awaiting, total: entries.length, offset, entries: entries.slice(offset, offset + limit) };
  });
  return { accrual };
}
