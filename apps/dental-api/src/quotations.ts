import { ageYearsAt, buildPresentation, buildQuotation, lockedLines, quotedPlanDigest } from "@kiorly/dental-domain";
import type { ApprovedExplanation, QuotationContent } from "@kiorly/dental-domain";
import type { QuotationLine } from "@kiorly/dental-domain";
import type { PriceList, TreatmentPlan } from "@kiorly/dental-domain";
import { DomainError } from "@kiorly/vertical-framework";
import { patientDob, bad, clinicDay, checkRev, dateOnly, ident, notFound, obj, oneOf, row, str } from "./core.ts";
import type { Ctx, Op, Rec } from "./core.ts";
import { addDays } from "./clinic-time.ts";

const DEFAULT_VALID_DAYS = 30;
export const PRESENTATION_FLAG = "dental.treatment_presentation";

/** Financial quotations (the money offer), separate from clinical acceptance and consent. Versions are immutable (also enforced by the database). */
export function quotationsApi(op: Op) {
  const view = (r: Rec, today: string, plan?: TreatmentPlan) => ({
    id: r.id, rev: r.rv, planId: r.plan_id, patientRef: r.patient_ref, version: r.version, currency: r.currency, lines: r.lines, totalMinor: Number(r.total_minor), status: r.status,
    validUntil: dateOnly(r.valid_until as Date), expired: r.status === "ISSUED" && dateOnly(r.valid_until as Date) < today, issuedAt: (r.issued_at as Date).toISOString(), issuedBy: r.issued_by,
    priceListVersion: r.price_list_version, digest: r.digest, decision: r.decision, ...(plan ? { planChanged: quotedPlanDigest(plan) !== r.plan_digest } : {}),
  });
  const today = (x: Ctx) => clinicDay(x);

  const issue = op({ name: "quotation-issue", perm: ["dental.plan", "dental.billing.manage"], write: true, entity: "quotation" }, async (x, i: Rec) => {
    const id = ident(i.quotationId, "quotationId"); const planId = ident(i.planId, "planId");
    const pr = await row(x.c, "plans", x.orgId, planId, true); const plan = pr.plan as TreatmentPlan; // the plan row lock serialises quoting of one plan
    if (["CANCELLED", "SUPERSEDED", "DECLINED", "COMPLETED"].includes(plan.clinical.state)) throw new DomainError("QUOTE_PLAN_CLOSED", `a ${plan.clinical.state} plan is not quoted`);
    const fees = (await x.c.query("select value, version from config where org_id=$1 and key='price_list' order by version desc limit 1", [x.orgId])).rows[0];
    const prices: PriceList = fees ? (fees.value as PriceList) : { currency: (await x.cfg()).currency, pricesMinor: {} };
    const discounts = i.discounts === undefined ? {} : (obj(i.discounts, "discounts") as Record<string, number>);
    if (Object.values(discounts).some((v) => v !== 0) && !x.p.permissions.includes("dental.billing.manage") && !x.p.permissions.includes("dental.admin")) throw new DomainError("FORBIDDEN", "a discount needs dental.billing.manage or dental.admin");
    // K1: items already invoiced or paid keep the amount that was quoted and billed; only the open items are priced again from the current price list.
    const prev = (await x.c.query("select lines from quotations where org_id=$1 and plan_id=$2 order by version desc limit 1", [x.orgId, planId])).rows[0]?.lines as QuotationLine[] | undefined;
    const q = buildQuotation(plan, prices, discounts, lockedLines(plan, prev));
    const days = i.validDays === undefined ? DEFAULT_VALID_DAYS : Number(i.validDays);
    if (!Number.isInteger(days) || days < 1 || days > 365) throw bad("validDays is 1 to 365");
    const version = ((await x.c.query("select coalesce(max(version),0)::int v from quotations where org_id=$1 and plan_id=$2", [x.orgId, planId])).rows[0].v as number) + 1;
    await x.c.query("update quotations set status='SUPERSEDED', rv=rv+1 where org_id=$1 and plan_id=$2 and status in ('ISSUED','ACCEPTED')", [x.orgId, planId]);
    await x.c.query(
      "insert into quotations(org_id,id,plan_id,patient_ref,version,currency,lines,total_minor,price_list_version,plan_digest,digest,valid_until,issued_by,issued_at) values($1,$2,$3,$4,$5,$6,$7,$8,$9,$10,$11,$12,$13,$14)",
      [x.orgId, id, planId, plan.patientRef, version, q.currency, JSON.stringify(q.lines), q.totalMinor, fees?.version ?? 0, q.planDigest, q.digest, addDays(await today(x), days), x.p.userId, x.now]);
    return view((await x.c.query("select * from quotations where org_id=$1 and id=$2", [x.orgId, id])).rows[0] as Rec, await today(x), plan);
  });

  /** The patient's (or guardian's) money decision, recorded by staff. It changes nothing clinical: no acceptance of the plan and no consent. */
  const decide = op({ name: "quotation-decide", perm: ["dental.front_desk", "dental.billing.manage", "dental.plan"], write: true, entity: "quotation" }, async (x, i: Rec) => {
    const r = (await x.c.query("select * from quotations where org_id=$1 and id=$2 for update", [x.orgId, ident(i.quotationId, "quotationId")])).rows[0] as Rec | undefined;
    if (!r) throw notFound("quotation"); checkRev(r, i.expectedRev);
    const decision = oneOf(i.decision, "decision", ["ACCEPT", "DECLINE", "WITHDRAW"]);
    if (r.status !== "ISSUED") throw new DomainError("INVALID_TRANSITION", `the quotation is ${r.status}`);
    let record: Rec = { by: x.p.userId, at: x.now };
    if (decision === "ACCEPT") {
      if (dateOnly(r.valid_until as Date) < await today(x)) throw new DomainError("QUOTE_EXPIRED", "the quotation has expired; issue a new one");
      const plan = (await row(x.c, "plans", x.orgId, r.plan_id)).plan as TreatmentPlan;
      if (quotedPlanDigest(plan) !== r.plan_digest) throw new DomainError("QUOTE_STALE", "the plan changed after this quotation; issue a new one");
      if (["CANCELLED", "SUPERSEDED", "DECLINED"].includes(plan.clinical.state)) throw new DomainError("QUOTE_PLAN_CLOSED", `the plan is ${plan.clinical.state}`);
    }
    if (decision !== "WITHDRAW") {
      const minor = ageYearsAt(await patientDob(x.c, x.orgId, r.patient_ref), await today(x)) < (await x.cfg()).minorAgeYears;
      const by = oneOf(i.by, "by", ["PATIENT", "GUARDIAN"]);
      if (minor && by !== "GUARDIAN") throw new DomainError("GUARDIAN_REQUIRED", "a guardian decides the money arrangement for a minor");
      record = { ...record, signerName: str(i.signerName, "signerName", 120), signedBy: by };
    }
    await x.c.query("update quotations set status=$3, decision=$4, decided_at=$5, rv=rv+1 where org_id=$1 and id=$2", [x.orgId, r.id, { ACCEPT: "ACCEPTED", DECLINE: "DECLINED", WITHDRAW: "WITHDRAWN" }[decision], JSON.stringify(record), x.now]);
    return view((await x.c.query("select * from quotations where org_id=$1 and id=$2", [x.orgId, r.id])).rows[0] as Rec, await today(x));
  });

  const list = op({ name: "quotation-list", perm: ["dental.view"] }, async (x, i: { planId: string }) => {
    const plan = (await row(x.c, "plans", x.orgId, ident(i.planId, "planId"))).plan as TreatmentPlan; const on = await today(x);
    return { quotations: (await x.c.query("select * from quotations where org_id=$1 and plan_id=$2 order by version desc", [x.orgId, i.planId])).rows.map((r) => view(r as Rec, on, plan)) };
  });

  const presentation = op({ name: "plan-presentation", perm: ["dental.plan", "dental.front_desk"], flag: PRESENTATION_FLAG, entity: "quotation" }, async (x, i: Rec) => {
    const planId = ident(i.planId, "planId");
    const qid = ident(i.quotationId, "quotationId");
    const r = (await x.c.query("select * from quotations where org_id=$1 and id=$2 and plan_id=$3", [x.orgId, qid, planId])).rows[0] as Rec | undefined;
    if (!r) throw notFound("quotation");
    if (r.status === "WITHDRAWN" || r.status === "SUPERSEDED") throw new DomainError("QUOTE_CLOSED", `quotation is ${r.status}`);
    const rawExplanations = obj(i.explanations, "explanations") as Record<string, { text: string; alternatives?: { text: string; quotationDigest?: string }[]; visits?: number }>;
    const explanations: Record<string, ApprovedExplanation> = Object.fromEntries(
      Object.entries(rawExplanations).map(([code, e]) => [
        code,
        {
          text: e.text,
          alternatives: e.alternatives ?? [],
          ...(e.visits !== undefined ? { visits: e.visits } : {}),
        } satisfies ApprovedExplanation,
      ]),
    );
    const issuedBy = str(i.issuedBy ?? x.p.userId, "issuedBy", 80);
    const content: QuotationContent = {
      lines: r.lines as QuotationContent["lines"],
      totalMinor: Number(r.total_minor),
      currency: r.currency as string,
      planDigest: r.plan_digest as string,
      digest: r.digest as string,
    };
    return buildPresentation(content, explanations, issuedBy);
  });

  return { quotationIssue: issue, quotationDecide: decide, quotationList: list, planPresentation: presentation };
}
