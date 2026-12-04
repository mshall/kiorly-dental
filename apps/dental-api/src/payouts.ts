import { reconcile } from "@kiorex/engines";
import { DomainError } from "@kiorly/vertical-framework";
import { arr, ident, str } from "./core.ts";
import type { Ctx, Op, Rec } from "./core.ts";
import { audit } from "./db.ts";
import { vr, view } from "./vrecords.ts";

/**
 * E32 reconciliation on the shared engine (@kiorex/engines reconcile). Billing staff record each Kiorly Pay payout (which captured online payments it settles,
 * its gross, fees and net) and the practice's bank lines; the engine matches payouts to bank lines by reference or by amount and date, and leaves anything
 * ambiguous for a person, who may then match it by hand (same amount only, audited). Money invariants: whole minor units; a payout's gross equals what Dental
 * captured for its payments, net of refunds; a payment is in at most one payout; a bank line is matched at most once. Nothing is adjusted silently.
 * No Kiorly Pay flag check: payments already made stay serviceable (contracts 1.50.0).
 */
const PERM = ["dental.billing.manage"];
const whole = (v: unknown, f: string, min = 0): number => { if (!Number.isSafeInteger(v) || (v as number) < min) throw new DomainError("BAD_REQUEST", `${f} is a whole number of minor units`); return v as number; };
const day = (v: unknown, f: string) => { const s = str(v, f, 10); if (!/^\d{4}-\d{2}-\d{2}$/.test(s)) throw new DomainError("BAD_REQUEST", `${f} is YYYY-MM-DD`); return s; };

export function payoutsApi(op: Op) {
  const payoutImport = op({ name: "payout-record", perm: PERM, write: true, entity: "payout" }, async (x, i: Rec) => {
    const id = ident(i.payoutId, "payoutId"); const gross = whole(i.grossMinor, "grossMinor"), fees = whole(i.feesMinor, "feesMinor"); if (fees > gross) throw new DomainError("BAD_REQUEST", "fees cannot exceed the gross");
    const intents = [...new Set(arr<string>(i.intentIds, "intentIds").map((v, n) => ident(v, `intentIds[${n}]`)))]; if (!intents.length) throw new DomainError("BAD_REQUEST", "a payout settles at least one payment");
    await x.c.query("select pg_advisory_xact_lock(hashtext($1))", [`payouts:${x.orgId}`]);
    const rows = (await x.c.query("select intent_id, captured_minor, refunded_minor, currency from online_payments where org_id=$1 and intent_id = any($2)", [x.orgId, intents])).rows;
    const missing = intents.filter((t) => !rows.some((r) => r.intent_id === t)); if (missing.length) throw new DomainError("NOT_FOUND", `no online payment ${missing.join(", ")}`);
    const notCaptured = rows.filter((r) => Number(r.captured_minor) <= 0).map((r) => r.intent_id); if (notCaptured.length) throw new DomainError("PAYMENT_NOT_CAPTURED", `not captured: ${notCaptured.join(", ")}`);
    const currency = str(i.currency, "currency", 3); if (rows.some((r) => r.currency !== currency)) throw new DomainError("BAD_REQUEST", "the payout currency differs from its payments");
    const taken = (await x.c.query("select id, data from vertical_records where org_id=$1 and kind='kp_payout'", [x.orgId])).rows.filter((r) => r.id !== id && (r.data.intentIds as string[]).some((t) => intents.includes(t)));
    if (taken.length) throw new DomainError("ALREADY_PAID_OUT", `already in payout ${taken.map((r) => r.id).join(", ")}`);
    const expected = rows.reduce((a, r) => a + Number(r.captured_minor) - Number(r.refunded_minor), 0);
    if (expected !== gross) throw new DomainError("PAYOUT_GROSS_MISMATCH", `the payout gross is ${gross}; Dental captured ${expected} (net of refunds) for these payments`);
    const data = { payoutId: id, paidOn: day(i.paidOn, "paidOn"), currency, grossMinor: gross, feesMinor: fees, netMinor: gross - fees, intentIds: intents };
    return view(await vr.put(x, "kp_payout", id, data, { state: "RECORDED" }));
  });
  const bankLines = op({ name: "bank-lines-import", perm: PERM, write: true, entity: "bank-line" }, async (x, i: Rec) => {
    const lines = arr<Rec>(i.lines, "lines").map((l, n) => ({ lineId: ident(l.lineId, `lines[${n}].lineId`), date: day(l.date, "date"), amountMinor: whole(l.amountMinor, "amountMinor", 1), reference: String(l.reference ?? "").slice(0, 200) }));
    let added = 0; for (const l of lines) { const r = await x.c.query("insert into vertical_records(org_id,kind,id,state,data) values($1,'bank_line',$2,'OPEN',$3) on conflict do nothing", [x.orgId, l.lineId, JSON.stringify(l)]); added += r.rowCount ?? 0; }
    return { id: x.key, added, skipped: lines.length - added };
  });
  async function state(x: Ctx) {
    const payouts = (await vr.list(x.c, x.orgId, "kp_payout")).map((r) => r.data); const lines = (await vr.list(x.c, x.orgId, "bank_line")).map((r) => r.data);
    const manual = (await vr.list(x.c, x.orgId, "recon_match")).map((r) => r.data as { payoutId: string; lineId: string });
    return { payouts, lines, manual };
  }
  const run = op({ name: "reconciliation-run", perm: PERM, write: true, entity: "reconciliation" }, async (x) => {
    const { payouts, lines, manual } = await state(x);
    const mp = new Set(manual.map((m) => m.payoutId)), ml = new Set(manual.map((m) => m.lineId));
    const res = reconcile.reconcile(payouts.filter((p) => !mp.has(p.payoutId)).map((p) => ({ id: p.payoutId, amountMinor: p.netMinor, reference: p.payoutId, date: p.paidOn })),
      lines.filter((l) => !ml.has(l.lineId)).map((l) => ({ id: l.lineId, amountMinor: l.amountMinor, reference: l.reference, date: l.date })));
    const out = { matches: [...manual.map((m) => ({ payoutId: m.payoutId, lineId: m.lineId, kind: "MANUAL" })), ...res.matches.map((m) => ({ payoutId: m.ledgerId, lineId: m.lineId, kind: m.kind }))], unmatchedPayouts: res.unmatchedLedger, unmatchedLines: res.unmatchedLines, at: x.now };
    await vr.put(x, "recon_run", `run-${x.key}`.slice(0, 80), out, { state: out.unmatchedPayouts.length || out.unmatchedLines.length ? "EXCEPTIONS" : "CLEAN" });
    return { id: x.key, ...out };
  });
  /** A person settles what the engine left (ambiguous or differently referenced): same amount only, each payout and line once, audited. */
  const manualMatch = op({ name: "reconciliation-manual-match", perm: PERM, write: true, entity: "reconciliation" }, async (x, i: Rec) => {
    const p = await vr.get(x.c, x.orgId, "kp_payout", ident(i.payoutId, "payoutId")); const l = await vr.get(x.c, x.orgId, "bank_line", ident(i.lineId, "lineId"));
    if (p.data.netMinor !== l.data.amountMinor) throw new DomainError("AMOUNT_MISMATCH", "the bank line and the payout net differ; record the difference instead of matching");
    const { manual } = await state(x); if (manual.some((m) => m.payoutId === p.id || m.lineId === l.id)) throw new DomainError("ALREADY_MATCHED", "this payout or bank line is already matched");
    const note = i.note ? str(i.note, "note", 300) : null;
    await vr.put(x, "recon_match", `${p.id}:${l.id}`.slice(0, 120), { payoutId: p.id, lineId: l.id, by: x.p.userId, at: x.now, note }, { state: "MATCHED" });
    await audit(x.c, x.orgId, x.p.userId, "RECON_MANUAL_MATCH", "payout", p.id, { lineId: l.id });
    return { id: `${p.id}:${l.id}`, payoutId: p.id, lineId: l.id };
  });
  return { payoutImport, bankLines, reconRun: run, reconManualMatch: manualMatch };
}
