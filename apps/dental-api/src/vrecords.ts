import { DomainError } from "@kiorly/vertical-framework";
import type { Tx } from "./db.ts";
import type { Ctx, Rec } from "./core.ts";

/** Generic tenant-scoped store for the wave 2 aggregates (one table, `kind` per aggregate). Optimistic revision on update; never deleted by the application role. */
export const vr = {
  async put(x: Ctx, kind: string, id: string, data: unknown, o: { patientRef?: string | null; state?: string | null } = {}): Promise<Rec> {
    const r = await x.c.query("insert into vertical_records(org_id,kind,id,patient_ref,state,data) values($1,$2,$3,$4,$5,$6) returning *", [x.orgId, kind, id, o.patientRef ?? null, o.state ?? null, JSON.stringify(data)]);
    return r.rows[0] as Rec;
  },
  async get(c: Tx, orgId: string, kind: string, id: string, lock = false): Promise<Rec> {
    const r = await c.query(`select * from vertical_records where org_id=$1 and kind=$2 and id=$3${lock ? " for update" : ""}`, [orgId, kind, id]);
    if (!r.rowCount) throw new DomainError("NOT_FOUND", `${kind} ${id}`);
    return r.rows[0] as Rec;
  },
  async find(c: Tx, orgId: string, kind: string, id: string): Promise<Rec | undefined> { return (await c.query("select * from vertical_records where org_id=$1 and kind=$2 and id=$3", [orgId, kind, id])).rows[0] as Rec | undefined; },
  async update(x: Ctx, kind: string, id: string, data: unknown, o: { state?: string | null; expectedRev?: unknown } = {}): Promise<Rec> {
    const cur = await vr.get(x.c, x.orgId, kind, id, true);
    if (o.expectedRev !== undefined && o.expectedRev !== cur.rv) throw new DomainError("VERSION_CONFLICT", `expected revision ${String(o.expectedRev)}, record is at ${String(cur.rv)}`);
    return (await x.c.query("update vertical_records set data=$4, state=coalesce($5,state), rv=rv+1, updated_at=now() where org_id=$1 and kind=$2 and id=$3 returning *", [x.orgId, kind, id, JSON.stringify(data), o.state ?? null])).rows[0] as Rec;
  },
  /** Every record of a kind: for totals and matching, where a page would be a silently partial answer. */
  async all(c: Tx, orgId: string, kind: string): Promise<Rec[]> { return (await c.query("select * from vertical_records where org_id=$1 and kind=$2 order by created_at, id", [orgId, kind])).rows as Rec[]; },
  async list(c: Tx, orgId: string, kind: string, f: { patientRef?: string; state?: string; limit?: number } = {}): Promise<Rec[]> {
    return (await c.query("select * from vertical_records where org_id=$1 and kind=$2 and ($3::text is null or patient_ref=$3) and ($4::text is null or state=$4) order by created_at limit $5", [orgId, kind, f.patientRef ?? null, f.state ?? null, Math.min(f.limit ?? 500, 2000)])).rows as Rec[];
  },
};
export const view = (r: Rec) => ({ id: r.id, rev: r.rv, state: r.state, patientRef: r.patient_ref ?? undefined, ...r.data });
