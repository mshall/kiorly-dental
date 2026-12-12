// ADR-113: a refund or write-off is asked for by one person and approved by a different one. No amount limits are set: every amount needs the second person.
import { DomainError, postLedger } from "@kiorly/vertical-framework";
import { makerChecker } from "@kiorly/engines";
import { PAYMENT_METHODS, balance, paidNet, writeOffInvoice } from "@kiorly/dental-domain";
import type { Invoice } from "@kiorly/dental-domain";
import { bad, ident, num, oneOf, row, str } from "./core.ts";
import type { Ctx, Op, Rec } from "./core.ts";

const BILL = ["dental.billing.manage"];
const DECIDE = ["dental.billing.manage", "dental.admin"];
const view = (r: Rec) => ({ id: r.id, kind: r.kind, invoiceId: r.invoice_id, amountMinor: Number(r.amount_minor), currency: r.currency, method: r.method ?? null, reason: r.reason, state: r.state,
  requestedBy: r.requested_by, requestedAt: new Date(r.requested_at).toISOString(), decidedBy: r.decided_by ?? null, decidedAt: r.decided_at ? new Date(r.decided_at).toISOString() : null });
const find = async (x: Ctx, id: string) => { const r = (await x.c.query("select * from money_approvals where org_id=$1 and id=$2 for update", [x.orgId, id])).rows[0] as Rec | undefined; if (!r) throw new DomainError("NOT_FOUND", "approval request"); return r; };

type Use = { kind: "REFUND"; invoiceId: string; amountMinor: number; method: string };
/** Marks an approval as spent on exactly this refund. The same `ref` (a retried request) may claim it again; anything else may not. */
export async function claimApproval(x: Ctx, approvalId: unknown, u: Use, ref: string): Promise<void> {
  if (typeof approvalId !== "string" || !approvalId) throw new DomainError("APPROVAL_REQUIRED", "a refund needs another person's approval: ask for it, then send its approvalId");
  const r = await find(x, ident(approvalId, "approvalId"));
  if (r.kind !== u.kind || r.invoice_id !== u.invoiceId || Number(r.amount_minor) !== u.amountMinor || r.method !== u.method) throw new DomainError("APPROVAL_MISMATCH", "the approval is for a different refund");
  if (r.state === "USED" && r.used_ref === ref) return;
  if (r.state === "USED") throw new DomainError("APPROVAL_USED", "this approval has already been used");
  if (r.state !== "APPROVED") throw new DomainError("APPROVAL_REQUIRED", "the refund is not approved");
  await x.c.query("update money_approvals set state='USED', used_ref=$3 where org_id=$1 and id=$2", [x.orgId, r.id, ref]);
}

export function approvalsApi(op: Op) {
  const moneyAsk = op({ name: "request-money-approval", perm: BILL, write: true, entity: "money-approval" }, async (x, i: Rec) => {
    const id = ident(i.approvalId, "approvalId"); const kind = oneOf(i.kind, "kind", ["REFUND", "WRITE_OFF"] as const); const invoiceId = ident(i.invoiceId, "invoiceId");
    const inv = (await row(x.c, "invoices", x.orgId, invoiceId)).invoice as Invoice; const amountMinor = num(i.amountMinor, "amountMinor");
    if (inv.status !== "ISSUED") throw new DomainError("INVALID_TRANSITION", "only an issued invoice");
    if (!Number.isSafeInteger(amountMinor) || amountMinor <= 0) throw bad("amountMinor must be a positive whole number of minor units");
    const method = kind === "REFUND" ? oneOf(i.method, "method", PAYMENT_METHODS) : null;
    if (kind === "REFUND" && amountMinor > paidNet(inv)) throw new DomainError("REFUND_TOO_LARGE", "the refund is more than was paid");
    if (kind === "WRITE_OFF" && amountMinor > balance(inv)) throw new DomainError("WRITE_OFF_TOO_LARGE", "the write-off is more than the balance");
    const done = await x.c.query("insert into money_approvals(org_id,id,kind,invoice_id,amount_minor,currency,method,reason,state,requested_by,requested_at) values($1,$2,$3,$4,$5,$6,$7,$8,'REQUESTED',$9,$10) on conflict do nothing",
      [x.orgId, id, kind, invoiceId, amountMinor, inv.currency, method, str(i.reason, "reason", 300), x.p.userId, x.now]);
    if (!done.rowCount) throw new DomainError("DUPLICATE", "an approval request with this id exists");
    return view(await find(x, id));
  });
  /** Approving a write-off posts it at once; approving a refund lets the desk (or Kiorly Pay) pay it out once. */
  const moneyDecide = op({ name: "decide-money-approval", perm: DECIDE, write: true, entity: "money-approval" }, async (x, i: Rec) => {
    const r = await find(x, ident(i.approvalId, "approvalId"));
    if (typeof i.approve !== "boolean") throw bad("approve must be true or false");
    const v = makerChecker.decideMakerChecker({ state: r.state, makerId: r.requested_by }, { id: x.p.userId, qualified: DECIDE.some((p) => x.p.permissions.includes(p)) }, "REQUESTED");
    if (!v.ok) throw new DomainError(v.code, v.code === "MAKER_CANNOT_CHECK" ? "the person who asked cannot decide" : v.code === "NOT_PENDING" ? "this request is not waiting" : "deciding needs a billing or admin permission");
    await x.c.query("update money_approvals set state=$3, decided_by=$4, decided_at=$5 where org_id=$1 and id=$2", [x.orgId, r.id, i.approve ? "APPROVED" : "REJECTED", x.p.userId, x.now]);
    if (i.approve && r.kind === "WRITE_OFF") {
      const inv = writeOffInvoice((await row(x.c, "invoices", x.orgId, r.invoice_id, true)).invoice as Invoice,
        { id: r.id, amountMinor: Number(r.amount_minor), at: x.now, by: r.requested_by, approvedBy: x.p.userId, reason: r.reason });
      await x.c.query("update invoices set invoice=$3, rv=rv+1 where org_id=$1 and id=$2", [x.orgId, r.invoice_id, JSON.stringify(inv)]);
      await postLedger(x.c, x.orgId, { postingKey: `invoice:${r.invoice_id}:writeoff:${r.id}`, kind: "WRITE_OFF", debit: "BAD_DEBT", credit: "RECEIVABLE", amountMinor: Number(r.amount_minor), currency: inv.currency, sourceType: "invoice", sourceId: r.invoice_id });
    }
    return view(await find(x, r.id));
  });
  const moneyAsks = op({ name: "list-money-approvals", perm: ["dental.billing.view"] }, async (x, i: { state?: string }) => ({
    approvals: ((await x.c.query("select * from money_approvals where org_id=$1 and ($2::text is null or state=$2) order by requested_at desc, id limit 200", [x.orgId, i.state ?? null])).rows as Rec[]).map(view) }));
  return { moneyAsk, moneyDecide, moneyAsks };
}
