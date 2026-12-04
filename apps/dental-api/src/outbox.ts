import { outboxRunner } from "@kiorex/engines";
import { randomUUID } from "node:crypto";
import { DENTAL_EVENTS } from "@kiorly/dental-domain";
import type { DentalEventName } from "@kiorly/dental-domain";
import { DomainError, dispatchSqlOutbox, emitOutboxEvent, sqlOutboxOps } from "@kiorly/vertical-framework";
import type { Db, Tx } from "./db.ts";
import { audit } from "./db.ts";
import type { Principal } from "./auth.ts";
import { KIOREX_ROUTED, DENTAL_AGGREGATES, contractPort } from "./wire.ts";

/**
 * Transactional outbox: the event row commits with the business change. Payloads are limited to the fields declared in DENTAL_EVENTS
 * (ids, versions, codes, hashes): anything else is dropped here, so a name, note or finding can never reach the outbox.
 * Queued for Kiorex (PENDING) only when the organisation is connected AND a Kiorex receiver accepts the type (KIOREX_ROUTED, empty today); everything else is the
 * local audit trail of domain events (SENT / LOCAL_ONLY).
 */
export async function emit(c: Tx, orgId: string, name: DentalEventName, payload: Record<string, unknown>, idempotencyKey: string, at: string): Promise<void> {
  const def = DENTAL_EVENTS[name];
  const body: Record<string, unknown> = {};
  for (const f of def.fields) { if (payload[f] === undefined) throw new Error(`event ${name} is missing ${f}`); body[f] = payload[f]; }
  await emitOutboxEvent(c, { eventId: randomUUID(), name, version: def.version, occurredAt: at, tenantId: orgId, idempotencyKey, payload: body }, { aggregates: DENTAL_AGGREGATES, contract: contractPort, routed: KIOREX_ROUTED, strict: process.env.KX_CONTRACT_STRICT === "1" });
}

export type { DispatchResult } from "@kiorly/vertical-framework";
/** Delivery through the shared outbox state machine (@kiorex/engines outboxRunner over the vertical-framework SQL store, G-P1-04). */
export const dispatchOutbox = (db: Db, send: (ev: unknown) => Promise<void>, now = new Date()) => dispatchSqlOutbox(db, send, outboxRunner, now);
/** Outbound dead letter: the shared list and audited, permissioned replay (engines replayFailed through vertical-framework sqlOutboxOps). */
export function outboxApi(d: { db: Db; now: () => string }) {
  return sqlOutboxOps<Tx, Principal>(d.db, d.now, outboxRunner, (p) => { if (!p.permissions.includes("dental.inbox.replay")) throw new DomainError("FORBIDDEN", "missing dental.inbox.replay"); }, (c, p, id, reason) => audit(c, p.orgId, p.userId, "OUTBOX_REPLAYED", "outbox_event", id, { reason }));
}
