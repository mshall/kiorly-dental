import { signControlPlaneRequest } from "@kiorex/contracts";
import type { Db } from "./db.ts";

const PATH = "/api/v1/professional/product";

/** Off unless every value is set. KD_PRO_CALENDAR_ORGS lists the organisations that take part; there is no "all". */
export function calendarSyncConfig(env: Record<string, string | undefined> = process.env) {
  const url = env.KIOREX_PRO_CALENDAR_URL?.trim().replace(/\/+$/, "");
  const productKey = env.KIOREX_PRO_CALENDAR_PRODUCT_KEY?.trim();
  const productSecret = env.KX_SECRET_PRO_CALENDAR?.trim();
  const orgs = (env.KD_PRO_CALENDAR_ORGS ?? "").split(",").map((s) => s.trim()).filter(Boolean);
  return url && productKey && productSecret && orgs.length ? { url, productKey, productSecret, orgs } : undefined;
}

/**
 * Tells a linked dentist's Kiorex calendar when they are booked, moved or cancelled here, so other organisations see them as busy.
 * It reads appointments after the fact and never takes part in booking: if Kiorex is unreachable, booking works as before and the rows are
 * sent on a later pass. Only ids and times are sent. A collision is flagged by Kiorex, not blocked here.
 * What was sent is remembered in memory: a restart sends current and future appointments again, which is safe (same reference, same row).
 */
export function calendarSync(db: Pick<Db, "system">, cfg: NonNullable<ReturnType<typeof calendarSyncConfig>>, send: typeof fetch = fetch) {
  const sent = new Map<string, string>();
  let running = false;

  async function post(path: string, payload: Record<string, string>): Promise<number> {
    const url = new URL(cfg.url + PATH + path);
    const body = JSON.stringify(payload);
    const { headers } = signControlPlaneRequest({ productKey: cfg.productKey, productSecret: cfg.productSecret, method: "POST", path: url.pathname, body });
    try {
      const res = await send(url, { method: "POST", headers: { "content-type": "application/json", ...headers }, body, signal: AbortSignal.timeout(8000) });
      await res.text();
      return res.status;
    } catch { return 0; }
  }

  /** One pass. Stops at the first failure a retry can fix; refused rows (400, 409, 422) are reported and do not hold back the others. */
  return async function tick(): Promise<{ sent: number; refused: string[]; complete: boolean }> {
    const out = { sent: 0, refused: [] as string[], complete: false };
    if (running) return out;
    running = true;
    try {
      const { rows } = await db.system((c) => c.query("select org_id, id, dentist_id, starts_at, ends_at, state, rv from appointments where org_id = any($1) and starts_at >= now() - interval '1 day' order by starts_at, id", [cfg.orgs]));
      for (const r of rows) {
        const key = `${r.org_id}:${r.id}`, version = `${r.rv}:${r.state}`;
        if (sent.get(key) === version) continue;
        const ref = { orgRef: String(r.org_id), reference: String(r.id), source: "DENTAL" };
        let status: number;
        if (["CANCELLED", "NO_SHOW", "RESCHEDULED"].includes(r.state)) status = await post("/holds/cancel", ref);
        else {
          status = await post("/records", { ...ref, practitionerRef: String(r.dentist_id), category: "APPOINTMENT", startsAt: new Date(r.starts_at).toISOString(), endsAt: new Date(r.ends_at).toISOString() });
          // 404: this dentist is not linked to a professional identity. If the appointment was moved from one who is, free their time.
          if (status === 404) status = await post("/holds/cancel", ref);
        }
        if (status === 400 || status === 409 || status === 422) out.refused.push(key);
        else if (status < 200 || status >= 300) return out;
        sent.set(key, version);
        out.sent++;
      }
      out.complete = true;
      return out;
    } finally { running = false; }
  };
}
