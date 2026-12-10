import { checkTeeth } from "@kiorly/dental-domain";
import type { TreatmentPlan } from "@kiorly/dental-domain";
import { DomainError } from "@kiorly/vertical-framework";
import { audit } from "./db.ts";
import { bad, clinicDay, checkRev, dateOnly, ident, notFound, num, oneOf, patientDob, row, str } from "./core.ts";
import type { Ctx, Op, Rec } from "./core.ts";

const KINDS = ["RESTORATIVE", "IMPLANT", "GRAFT", "ANAESTHETIC", "CEMENT", "PROSTHETIC", "OTHER"] as const;
const optMinor = (v: unknown, n: string): number | null => {
  if (v === undefined || v === null || v === "") return null; const x = num(v, n);
  if (!Number.isSafeInteger(x) || x < 0) throw bad(`${n} is whole minor units, zero or more`); return x;
};
const posInt = (v: unknown, n: string, max = 100_000): number => { const x = num(v, n); if (!Number.isInteger(x) || x < 1 || x > max) throw bad(`${n} is a whole number from 1 to ${max}`); return x; };

/** Material traceability (lot, reference, expiry, who received it, who it was used on) and the lab price of a case. Unknown cost stays unknown. */
export function materialsApi(op: Op) {
  const lotView = (r: Rec, used: number, today: string) => ({
    id: r.id, rev: r.rv, kind: r.kind, name: r.name, manufacturer: r.manufacturer, reference: r.reference, lot: r.lot, expiry: r.expiry ? dateOnly(r.expiry as Date) : null,
    unitCostMinor: r.unit_cost_minor === null ? null : Number(r.unit_cost_minor), currency: r.currency, qtyReceived: r.qty_received, qtyUsed: used, qtyRemaining: r.qty_received - used,
    status: r.status, expired: !!r.expiry && dateOnly(r.expiry as Date) < today, recallReason: r.recall_reason, recalledAt: r.recalled_at ? (r.recalled_at as Date).toISOString() : null,
  });
  const used = async (x: Ctx, lotId: string): Promise<number> => Number((await x.c.query("select coalesce(sum(qty),0)::int n from material_usages where org_id=$1 and lot_id=$2", [x.orgId, lotId])).rows[0].n);
  const getLot = async (x: Ctx, id: string, lock = false): Promise<Rec> => {
    const r = (await x.c.query(`select * from material_lots where org_id=$1 and id=$2${lock ? " for update" : ""}`, [x.orgId, id])).rows[0] as Rec | undefined;
    if (!r) throw notFound("material lot"); return r;
  };

  const receive = op({ name: "material-lot-receive", perm: ["dental.admin", "dental.assist"], write: true, entity: "material-lot" }, async (x, i: Rec) => {
    const id = ident(i.lotId, "lotId"); const expiry = i.expiry ? str(i.expiry, "expiry", 10) : null;
    if (expiry && !/^\d{4}-\d{2}-\d{2}$/.test(expiry)) throw bad("expiry is YYYY-MM-DD");
    if (expiry && expiry < await clinicDay(x)) throw new DomainError("LOT_EXPIRED", "an expired lot is not received into stock");
    await x.c.query("insert into material_lots(org_id,id,kind,name,manufacturer,reference,lot,expiry,unit_cost_minor,currency,qty_received,created_by,created_at) values($1,$2,$3,$4,$5,$6,$7,$8,$9,$10,$11,$12,$13)",
      [x.orgId, id, oneOf(i.kind, "kind", KINDS), str(i.name, "name", 120), str(i.manufacturer, "manufacturer", 80), str(i.reference, "reference", 80), str(i.lot, "lot", 80), expiry, optMinor(i.unitCostMinor, "unitCostMinor"), (await x.cfg()).currency, posInt(i.qty, "qty"), x.p.userId, x.now]);
    return lotView(await getLot(x, id), 0, await clinicDay(x));
  });

  const list = op({ name: "material-lot-list", perm: ["dental.view"] }, async (x) => {
    const rows = (await x.c.query("select l.*, coalesce((select sum(qty) from material_usages u where u.org_id=l.org_id and u.lot_id=l.id),0)::int used from material_lots l where l.org_id=$1 order by l.status desc, l.expiry nulls last, l.name limit 500", [x.orgId])).rows;
    const on = await clinicDay(x); const lots = rows.map((r) => lotView(r as Rec, r.used as number, on));
    // cost is a money figure: only people who may see billing see it
    return { lots: x.p.permissions.includes("dental.billing.view") || x.p.permissions.includes("dental.admin") ? lots : lots.map((l) => ({ ...l, unitCostMinor: undefined })) };
  });

  const use = op({ name: "material-use", perm: ["dental.treat", "dental.assist", "dental.chart"], write: true, entity: "material-use" }, async (x, i: Rec) => {
    const id = ident(i.usageId, "usageId"); const lotId = ident(i.lotId, "lotId"); const patientRef = ident(i.patientRef, "patientRef"); await patientDob(x.c, x.orgId, patientRef);
    const qty = posInt(i.qty ?? 1, "qty", 100); let planId: string | null = null, itemId: string | null = null, tooth: number | null = null, workOrderId: string | null = null;
    if (i.planId !== undefined) {
      planId = ident(i.planId, "planId"); const plan = (await row(x.c, "plans", x.orgId, planId)).plan as TreatmentPlan;
      if (plan.patientRef !== patientRef) throw bad("the plan belongs to another patient");
      itemId = ident(i.itemId, "itemId"); const it = plan.items.find((n) => n.id === itemId); if (!it) throw notFound(`plan item ${itemId}`);
      tooth = it.tooth ?? null;
    }
    if (i.tooth !== undefined) tooth = checkTeeth([i.tooth])[0]!;
    if (i.workOrderId !== undefined) {
      workOrderId = ident(i.workOrderId, "workOrderId"); const wo = await row(x.c, "work_orders", x.orgId, workOrderId);
      if (wo.patient_ref !== patientRef) throw bad("the work order belongs to another patient");
    }
    const lot = await getLot(x, lotId, true); // the row lock serialises two chairs using the last unit
    if (lot.status === "RECALLED") throw new DomainError("LOT_RECALLED", "this lot is recalled and must not be used");
    if (lot.expiry && dateOnly(lot.expiry as Date) < await clinicDay(x)) throw new DomainError("LOT_EXPIRED", "this lot is expired");
    const remaining = lot.qty_received - (await used(x, lotId));
    if (qty > remaining) throw new DomainError("LOT_EXHAUSTED", `only ${remaining} left in this lot`);
    await x.c.query("insert into material_usages(org_id,id,lot_id,patient_ref,plan_id,item_id,work_order_id,tooth,qty,unit_cost_minor,currency,used_by,used_at) values($1,$2,$3,$4,$5,$6,$7,$8,$9,$10,$11,$12,$13)",
      [x.orgId, id, lotId, patientRef, planId, itemId, workOrderId, tooth, qty, lot.unit_cost_minor, lot.currency, x.p.userId, x.now]);
    return { id, lotId, patientRef, planId, itemId, tooth, qty, remaining: remaining - qty };
  });

  const recall = op({ name: "material-lot-recall", perm: ["dental.admin"], write: true, entity: "material-lot" }, async (x, i: Rec) => {
    const lot = await getLot(x, ident(i.lotId, "lotId"), true); checkRev(lot, i.expectedRev);
    if (lot.status === "RECALLED") throw new DomainError("INVALID_TRANSITION", "already recalled");
    await x.c.query("update material_lots set status='RECALLED', recall_reason=$3, recalled_at=$4, rv=rv+1 where org_id=$1 and id=$2", [x.orgId, lot.id, str(i.reason, "reason", 300), x.now]);
    return lotView(await getLot(x, lot.id), await used(x, lot.id), await clinicDay(x));
  });

  /** Recall trace: every patient the lot was used on (audited read: the answer names patients). */
  const trace = op({ name: "material-lot-trace", perm: ["dental.admin", "dental.treat"] }, async (x, i: { lotId: string }) => {
    const lot = await getLot(x, ident(i.lotId, "lotId"));
    const uses = (await x.c.query("select u.*, p.profile->>'fullName' n, p.profile->>'phone' ph from material_usages u join patients p on p.org_id=u.org_id and p.patient_ref=u.patient_ref where u.org_id=$1 and u.lot_id=$2 order by u.used_at", [x.orgId, lot.id])).rows;
    await audit(x.c, x.orgId, x.p.userId, "read:material-lot-trace", "material-lot", lot.id, { patients: new Set(uses.map((u) => u.patient_ref)).size });
    return { lot: lotView(lot, uses.reduce((a, u) => a + u.qty, 0), await clinicDay(x)), uses: uses.map((u) => ({ usageId: u.id, patientRef: u.patient_ref, patientName: u.n ?? u.patient_ref, phone: u.ph ?? null, tooth: u.tooth, qty: u.qty, usedAt: (u.used_at as Date).toISOString(), planId: u.plan_id, itemId: u.item_id })) };
  });

  const forPatient = op({ name: "material-patient-list", perm: ["dental.view"], audit: true, entity: "patient" }, async (x, i: { patientRef: string }) => ({
    uses: (await x.c.query("select u.id, u.tooth, u.qty, u.used_at, u.plan_id, u.item_id, l.name, l.manufacturer, l.reference, l.lot, l.status from material_usages u join material_lots l on l.org_id=u.org_id and l.id=u.lot_id where u.org_id=$1 and u.patient_ref=$2 order by u.used_at desc limit 200", [x.orgId, i.patientRef]))
      .rows.map((r) => ({ usageId: r.id, name: r.name, manufacturer: r.manufacturer, reference: r.reference, lot: r.lot, recalled: r.status === "RECALLED", tooth: r.tooth, qty: r.qty, usedAt: (r.used_at as Date).toISOString(), planId: r.plan_id, itemId: r.item_id })),
  }));

  const caseCost = op({ name: "case-cost-record", perm: ["dental.billing.manage", "dental.admin", "dental.lab.manage"], write: true, entity: "case-cost" }, async (x, i: Rec) => {
    const id = ident(i.costId, "costId"); const planId = ident(i.planId, "planId"); const plan = (await row(x.c, "plans", x.orgId, planId)).plan as TreatmentPlan;
    const itemId = ident(i.itemId, "itemId"); if (!plan.items.some((n) => n.id === itemId)) throw notFound(`plan item ${itemId}`);
    const cost = num(i.costMinor, "costMinor"); if (!Number.isSafeInteger(cost) || cost === 0) throw bad("costMinor is whole minor units, not zero");
    const reason = i.reason ? str(i.reason, "reason", 300) : null; if (cost < 0 && !reason) throw new DomainError("REASON_REQUIRED", "a correction needs a reason");
    if (cost < 0) {
      const total = Number((await x.c.query("select coalesce(sum(cost_minor),0) s from case_costs where org_id=$1 and plan_id=$2 and item_id=$3", [x.orgId, planId, itemId])).rows[0].s);
      if (total + cost < 0) throw bad("a correction cannot take the case cost below zero");
    }
    let workOrderId: string | null = null;
    if (i.workOrderId !== undefined) { workOrderId = ident(i.workOrderId, "workOrderId"); const wo = await row(x.c, "work_orders", x.orgId, workOrderId); if (wo.patient_ref !== plan.patientRef) throw bad("the work order belongs to another patient"); }
    await x.c.query("insert into case_costs(org_id,id,work_order_id,plan_id,item_id,cost_minor,currency,reason,recorded_by,recorded_at) values($1,$2,$3,$4,$5,$6,$7,$8,$9,$10)", [x.orgId, id, workOrderId, planId, itemId, cost, (await x.cfg()).currency, reason, x.p.userId, x.now]);
    return { id, planId, itemId, costMinor: cost };
  });

  return { materialReceive: receive, materialList: list, materialUse: use, materialRecall: recall, materialTrace: trace, materialForPatient: forPatient, caseCost };
}
