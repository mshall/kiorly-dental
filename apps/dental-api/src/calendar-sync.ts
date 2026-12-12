import { signControlPlaneRequest } from "@kiorly/contracts";
import { DomainError } from "@kiorly/vertical-framework";
import type { Db } from "./db.ts";
import { withKiorlyEnv } from "./env-alias.ts";

const PATH = "/api/v1/professional/product";
type Config = NonNullable<ReturnType<typeof calendarSyncConfig>>;
export interface Booking { orgId: string; id: string; dentistId: string; start: string | Date; end: string | Date }

/** Off unless every value is set. KD_PRO_CALENDAR_ORGS lists the organisations that take part; there is no "all". */
export function calendarSyncConfig(raw: Record<string, string | undefined> = process.env) {
  const env = withKiorlyEnv(raw);
  const url = env.KIORLY_PRO_CALENDAR_URL?.trim().replace(/\/+$/, "");
  const productKey = env.KIORLY_PRO_CALENDAR_PRODUCT_KEY?.trim();
  const productSecret = env.KX_SECRET_PRO_CALENDAR?.trim();
  const orgs = (env.KD_PRO_CALENDAR_ORGS ?? "").split(",").map((s) => s.trim()).filter(Boolean);
  return url && productKey && productSecret && orgs.length ? { url, productKey, productSecret, orgs } : undefined;
}

function client(cfg: Config, send: typeof fetch) {
  return async function post(path: string, payload: Record<string, string>): Promise<{ status: number; code?: string }> {
    const url = new URL(cfg.url + PATH + path);
    const body = JSON.stringify(payload);
    const { headers } = signControlPlaneRequest({ productKey: cfg.productKey, productSecret: cfg.productSecret, method: "POST", path: url.pathname, body });
    try {
      const res = await send(url, { method: "POST", headers: { "content-type": "application/json", ...headers }, body, signal: AbortSignal.timeout(3000) });
      const answer = (await res.json().catch(() => null)) as { code?: unknown } | null;
      return { status: res.status, ...(typeof answer?.code === "string" ? { code: answer.code } : {}) };
    } catch { return { status: 0 }; }
  };
}

const booking = (b: Booking) => ({ orgRef: b.orgId, reference: b.id, source: "DENTAL", practitionerRef: b.dentistId, category: "APPOINTMENT", startsAt: new Date(b.start).toISOString(), endsAt: new Date(b.end).toISOString() });

/**
 * Asks before a booking is written: a dentist who is busy elsewhere is refused. An unlinked dentist, an organisation that does not take part
 * or an outage never blocks. A hold whose booking then fails expires by itself.
 */
export function calendarReserve(cfg: Config, send: typeof fetch = fetch) {
  const post = client(cfg, send);
  return async (b: Booking): Promise<void> => {
    if (!cfg.orgs.includes(b.orgId)) return;
    const res = await post("/holds", booking(b));
    if (res.status === 409 && res.code === "PRACTITIONER_NOT_AVAILABLE") throw new DomainError("SLOT_UNAVAILABLE", "the dentist is already committed elsewhere at that time");
  };
}

/**
 * Tells a linked dentist's Kiorly calendar when they are booked, moved or cancelled here, so other organisations see them as busy.
 * It reads appointments after the fact: if Kiorly is unreachable, booking works as before and the rows are sent on a later pass.
 * Only ids and times are sent.
 * What was sent is remembered in memory: a restart sends current and future appointments again, which is safe (same reference, same row).
 */
export function calendarSync(db: Pick<Db, "system">, cfg: Config, send: typeof fetch = fetch) {
  const sent = new Map<string, string>();
  let running = false;

  const request = client(cfg, send);
  const post = async (path: string, payload: Record<string, string>) => (await request(path, payload)).status;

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
          status = await post("/records", booking({ orgId: ref.orgRef, id: ref.reference, dentistId: String(r.dentist_id), start: r.starts_at, end: r.ends_at }));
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
