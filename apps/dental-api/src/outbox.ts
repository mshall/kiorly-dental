import { outboxRunner } from "@kiorly/engines";
import { randomUUID } from "node:crypto";
import { DENTAL_EVENTS } from "@kiorly/dental-domain";
import type { DentalEventName } from "@kiorly/dental-domain";
import { DomainError, PermanentDeliveryError, emitOutboxEvent, signedWebhookSender, sqlOutboxOps } from "@kiorly/vertical-framework";
import type { Db, Tx } from "./db.ts";
import { audit } from "./db.ts";
import type { Principal } from "./auth.ts";
import { MARKETPLACE_DENTAL_SOURCE, MARKETPLACE_ROUTED, DENTAL_AGGREGATES, contractPort } from "./wire.ts";
import { VERTICAL_EVENT_AGGREGATES } from "./vevents.ts";
import { OutboxBreaker, outboxIsParked, outboxPastHorizon, outboxResilienceConfig, outboxRetryDelayMs } from "./outbox-resilience.ts";

/**
 * Transactional outbox: the event row commits with the business change. Payloads are limited to the fields declared in DENTAL_EVENTS
 * (ids, versions, codes, hashes): anything else is dropped here, so a name, note or finding can never reach the outbox.
 * Queued for Kiorly (PENDING) only when the organisation is connected AND a Kiorly receiver accepts the type (KIORLY_ROUTED, empty today); everything else is the
 * local audit trail of domain events (SENT / LOCAL_ONLY).
 */
export async function emit(c: Tx, orgId: string, name: DentalEventName, payload: Record<string, unknown>, idempotencyKey: string, at: string): Promise<void> {
  const def = DENTAL_EVENTS[name];
  const body: Record<string, unknown> = {};
  for (const f of def.fields) { if (payload[f] === undefined) throw new Error(`event ${name} is missing ${f}`); body[f] = payload[f]; }
  await emitOutboxEvent(c, { eventId: randomUUID(), name, version: def.version, occurredAt: at, tenantId: orgId, idempotencyKey, payload: body }, { aggregates: DENTAL_AGGREGATES, contract: contractPort, routed: MARKETPLACE_ROUTED, strict: process.env.KX_CONTRACT_STRICT === "1" });
}

export type DispatchResult = { sent: number; failed: number; dead: number; skippedByBreaker: number };
/** Claim lease of one delivery (as the shared policy had it): a crashed worker's row is offered again after it. */
const LEASE_MS = 60_000;
/** One Kiorly webhook per process, so one breaker. Process-local by design; the durable truth is the table (see outboxReport). */
export const outboxBreaker = new OutboxBreaker();
const BREAKER_KEY = "kiorly";
const MAX_ROUNDS = 20;

/**
 * SQL expression of a row's aggregate (`<aggregateType>:<id>`), from the contract aggregate maps; NULL for a type without one (no ordering for it). Built only from
 * constants of this repository and validated as identifiers, never from request data.
 */
function aggregateKeySql(a: string): string {
  const id = /^[A-Za-z0-9_]+$/;
  const arms = Object.entries({ ...DENTAL_AGGREGATES, ...VERTICAL_EVENT_AGGREGATES }).filter(([n, [t, f]]) => id.test(n) && id.test(t) && id.test(f)).map(([n, [t, f]]) => `when '${n}' then '${t}:' || (${a}.event->'payload'->>'${f}')`);
  return arms.length ? `(case ${a}.event->>'name' ${arms.join(" ")} else null end)` : "null::text";
}

/**
 * Delivery of the outbound outbox. F-03 (V20.2 section 12), same behaviour as the Clinic outbox:
 * - a retryable failure keeps the row PENDING until it is older than the horizon (OUTBOX_DEAD_AFTER_MS, default 72 h); attempts only choose the cadence
 *   (fast 2^n seconds with jitter, then parked); a PermanentDeliveryError is DEAD at once;
 * - a row is attempted only while no earlier PENDING row of its aggregate exists (checked in the database, so it also holds across workers);
 * - a breaker stops the herd: after N consecutive failures the rest of the batch is left untouched (no attempt spent) and one probe goes through per cooldown.
 * It replaces the shared engine's attempt-count policy for this product (vertical-framework dispatchSqlOutbox, 8 attempts, about 4 minutes) without changing the table contract.
 */
export async function dispatchOutbox(db: Db, send: (ev: unknown) => Promise<void>, now = new Date(), o: { random?: () => number; limit?: number } = {}): Promise<DispatchResult> {
  const cfg = outboxResilienceConfig();
  const random = o.random ?? Math.random;
  const res: DispatchResult = { sent: 0, failed: 0, dead: 0, skippedByBreaker: 0 };
  type Due = { id: string; org_id: string; event: { name?: string }; attempts: number; created_at: Date; horizon_started_at: Date | null };
  // A delivered or permanently refused row frees the next event of its aggregate, so the sweep selects again (bounded) instead of leaving it for the next interval.
  for (let round = 0; round < MAX_ROUNDS; round++) {
    const progressBefore = res.sent + res.dead;
    const due = await db.system(async (c) => (await c.query(
      `select o.id::text as id, o.org_id, o.event, o.attempts, o.created_at, o.horizon_started_at from outbox o
       where o.status = 'PENDING' and o.next_attempt_at <= $1
         and not exists (select 1 from outbox p where p.org_id = o.org_id and p.id < o.id and p.status = 'PENDING' and ${aggregateKeySql("p")} = ${aggregateKeySql("o")})
       order by o.id limit $2`, [now, o.limit ?? 100])).rows as Due[]);
    for (const row of due) {
      if (!outboxBreaker.allow(BREAKER_KEY, now.getTime())) { res.skippedByBreaker++; continue; }
      const claimed = await db.system((c) => c.query("update outbox set next_attempt_at = $3 where id = $1::bigint and status = 'PENDING' and next_attempt_at <= $2", [row.id, now, new Date(now.getTime() + LEASE_MS)]));
      if (!claimed.rowCount) { outboxBreaker.release(BREAKER_KEY); continue; }
      const attempts = row.attempts + 1;
      try {
        await send(row.event);
        await db.system((c) => c.query("update outbox set status = 'SENT', attempts = $2, last_error = null where id = $1::bigint", [row.id, attempts]));
        outboxBreaker.success(BREAKER_KEY);
        res.sent++;
      } catch (e) {
        res.failed++;
        if (e instanceof PermanentDeliveryError) { // the receiver answered: it is up, the event is refused for good
          await db.system((c) => c.query("update outbox set status = 'DEAD', attempts = $2, last_error = $3 where id = $1::bigint", [row.id, attempts, `${e.code}: ${e.message}`.slice(0, 200)]));
          outboxBreaker.success(BREAKER_KEY);
          res.dead++;
          continue;
        }
        if (outboxBreaker.failure(BREAKER_KEY, now.getTime())) console.error("outbox breaker open: the Kiorly receiver keeps failing; rows are held, one probe per cooldown");
        const dead = outboxPastHorizon({ createdAt: row.created_at, horizonStartedAt: row.horizon_started_at }, now.getTime(), cfg);
        const text = (e instanceof Error ? e.message : String(e)).slice(0, 200);
        await db.system((c) => c.query("update outbox set attempts = $2, status = $3, next_attempt_at = $4, last_error = $5 where id = $1::bigint",
          [row.id, attempts, dead ? "DEAD" : "PENDING", new Date(now.getTime() + outboxRetryDelayMs(attempts, cfg, random)), dead ? `HORIZON: ${text}`.slice(0, 200) : text]));
        if (dead) res.dead++;
      }
    }
    if (res.sent + res.dead === progressBefore || !due.length) break;
  }
  return res;
}

/** What the outbound outbox holds for one organisation (no payloads): waiting (never tried), retrying (fast cadence), parked (slow cadence), dead (waiting for an audited replay). */
export async function outboxReport(db: Db, orgId: string, now = new Date()) {
  const rows = await db.system(async (c) => (await c.query("select status, attempts, created_at from outbox where org_id = $1 and status in ('PENDING', 'DEAD') and coalesce(last_error, '') <> 'LOCAL_ONLY'", [orgId])).rows as { status: string; attempts: number; created_at: Date }[]);
  const out = { waiting: 0, retrying: 0, parked: 0, dead: 0, oldestPendingAgeMs: 0, breakerOpen: outboxBreaker.isOpen(BREAKER_KEY) };
  for (const r of rows) {
    if (r.status === "DEAD") { out.dead++; continue; }
    if (r.attempts === 0) out.waiting++; else if (outboxIsParked(r.attempts)) out.parked++; else out.retrying++;
    out.oldestPendingAgeMs = Math.max(out.oldestPendingAgeMs, now.getTime() - r.created_at.getTime());
  }
  return out;
}
/**
 * VE-WC outbound: the signed sender to the Kiorly Dental webhook (POST /api/v1/webhooks/dental, the DENTAL partner registration's client key and webhook
 * secret). Only the types the source accepts are posted; any other PENDING row is dead at once (NOT_ROUTED) rather than sent to be refused.
 */
export function marketplaceSender(o: { url: string; clientKey: string; secret: string; fetch?: typeof fetch }): (ev: unknown) => Promise<void> {
  const send = signedWebhookSender({ url: o.url, clientKey: o.clientKey, secret: o.secret, ...(o.fetch ? { fetch: o.fetch } : {}) }, { ...DENTAL_AGGREGATES, ...VERTICAL_EVENT_AGGREGATES }, contractPort);
  return async (ev) => {
    const name = String((ev as { name?: unknown }).name ?? "");
    if (!MARKETPLACE_DENTAL_SOURCE.has(name)) throw new PermanentDeliveryError("NOT_ROUTED", `${name} is not accepted by the Kiorly Dental webhook`);
    return send(ev);
  };
}
/**
 * Outbound dead letter: the shared list and audited, permissioned replay (engines replayFailed through vertical-framework sqlOutboxOps). F-03: a replay also starts a
 * fresh horizon (`horizon_started_at`), so a replayed row is not dead again on its first failure just because it was created long ago.
 */
export function outboxApi(d: { db: Db; now: () => string }) {
  const authorize = (p: Principal) => { if (!p.permissions.includes("dental.inbox.replay")) throw new DomainError("FORBIDDEN", "missing dental.inbox.replay"); };
  const runner = { ...outboxRunner, replayFailed: async (store: { revived?: string[] }, orgId: string, ids: string[], now: () => Date) => {
    const r = await outboxRunner.replayFailed(store as never, orgId, ids, now);
    const revived = store.revived ?? [];
    if (revived.length) await d.db.system((c) => c.query("update outbox set horizon_started_at = $3 where org_id = $1 and id::text = any($2) and status = 'PENDING'", [orgId, revived, now()]));
    return r;
  } } as unknown as typeof outboxRunner;
  return { ...sqlOutboxOps<Tx, Principal>(d.db, d.now, runner, authorize, (c, p, id, reason) => audit(c, p.orgId, p.userId, "OUTBOX_REPLAYED", "outbox_event", id, { reason })), outboxReport: (p: Principal) => { authorize(p); return outboxReport(d.db, p.orgId, new Date(d.now())); } };
}
