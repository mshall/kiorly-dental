// V6-B06: what website holds and reservations occupy, read by the other booking paths so no channel double books. Ids and times only.
import type { Tx } from "./db.ts";

export interface SiteBusy { id: string; dentistId: string; chairId: string; branchId: string; start: string; end: string; state: "HELD" | "CONFIRMED" }
/** Live website holds (unexpired) and confirmed, not yet attached, reservations that overlap [from, to). */
export async function siteBusy(c: Tx, orgId: string, now: string, from: string, to: string): Promise<SiteBusy[]> {
  return (await c.query("select id, dentist_id, chair_id, branch_id, starts_at, ends_at, state from provider_site_reservations where org_id=$1 and kind='APPOINTMENT' and (state='CONFIRMED' or (state='HELD' and hold_expires_at > $2)) and starts_at < $4 and ends_at > $3", [orgId, now, from, to])).rows
    .map((r) => ({ id: r.id, dentistId: r.dentist_id, chairId: r.chair_id, branchId: r.branch_id, start: (r.starts_at as Date).toISOString(), end: (r.ends_at as Date).toISOString(), state: r.state }));
}
