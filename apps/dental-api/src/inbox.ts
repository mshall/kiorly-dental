import { createHash } from "node:crypto";
import { eventInbox, inboxRunner } from "@kiorex/engines";
import { PermanentError, SqlInboxStore, inboxApi as kvfInboxApi } from "@kiorly/vertical-framework";
import type { InboundEnvelope, InboundOutcome, InboxHandler } from "@kiorly/vertical-framework";
import type { Principal } from "./auth.ts";
import { audit } from "./db.ts";
import type { Db, Tx } from "./db.ts";
import { effectiveFlags } from "./core.ts";

/**
 * E46 inbound side for Kiorly Dental, on the same shared engine as Radiology (@kiorex/engines inboxRunner over vertical-framework SqlInboxStore): dedupe by
 * (organisation, source, eventId) in the same transaction as the effect, full-jitter retry, dead letter, and an audited, permissioned replay.
 * Gate: the platform service identity with dental.inbox.deliver, and the organisation's launch-locked dental.marketplace flag (inbound events only come from Kiorex).
 */
export const INBOX_FLAG = "dental.marketplace";
export { PermanentError } from "@kiorly/vertical-framework"; // the KVF class, so the shared runner's instanceof check dead-letters it
export type Envelope = InboundEnvelope;
export type Outcome = InboundOutcome;
type Handler = InboxHandler<Tx>;

const sha = (s: string) => createHash("sha256").update(s).digest("hex");
const s = (v: unknown, name: string, max = 200): string => { if (typeof v === "string" && v.trim() && v.length <= max) return v; throw new PermanentError(`${name} is missing or not text up to ${max} characters`); };
/** Revocations of these purposes do not touch clinical sharing; every other purpose (including an unknown one) does: fail closed. */
export const NON_CLINICAL_PURPOSES = ["MARKETING", "ANALYTICS", "NEWSLETTER", "PROMOTIONS"];

export const HANDLERS: Record<string, Handler> = {
  /**
   * contracts 1.21.0 PatientConsentRevoked: `patientId` is the Kiorex reference the patient linked with (patient_links.kiorex_user_ref). The link that lets the
   * Kiorex patient app read this practice's records is revoked; the practice's own records are untouched (they are the practice's legal record).
   */
  async PatientConsentRevoked(c, orgId, source, e, now) {
    const d = e.data; const patientId = s(d.patientId, "patientId", 128); const purpose = s(d.purposeCode, "purposeCode", 64); s(d.consentId, "consentId", 128);
    if (NON_CLINICAL_PURPOSES.includes(purpose.toUpperCase())) return;
    const r = await c.query("update patient_links set revoked_at=$3 where org_id=$1 and kiorex_user_ref=$2 and revoked_at is null", [orgId, patientId, now]);
    await audit(c, orgId, `inbox:${source}`, "CONSENT_REVOKED_APPLIED", "patient_consent", sha(patientId).slice(0, 16), { purposeCode: purpose, linksRevoked: r.rowCount ?? 0 });
  },
};

/** S24 (KVF 1.8): the inbound API is KVF `inboxApi`; Dental supplies its handlers, permissions, flag and audit line. */
export function inboxApi(d: { db: Db; now: () => string }, opts: { random?: () => number; handlers?: Record<string, Handler> } = {}) {
  const store = new SqlInboxStore<Tx>(d.db);
  const runner = new inboxRunner.InboxRunner<Tx>(store as unknown as inboxRunner.InboxStore<Tx>, { retry: eventInbox.defaultRetry(opts.random ?? Math.random), now: () => new Date(d.now()) });
  const api = kvfInboxApi<Principal, Tx>({
    db: d.db, now: d.now, store: store as never, runner: runner as never, handlers: opts.handlers ?? HANDLERS,
    who: (p) => ({ orgId: p.orgId, userId: p.userId, isService: p.role === "SERVICE" }),
    canDeliver: (p) => p.permissions.includes("dental.inbox.deliver"), canReplay: (p) => p.permissions.includes("dental.inbox.replay"),
    flagOn: async (c, orgId) => effectiveFlags((await c.query("select key, enabled, gate_evidence from flag_state where org_id=$1", [orgId])).rows).has(INBOX_FLAG), flagKey: INBOX_FLAG,
    audit: (c, orgId, actor, action, entity, id, detail) => audit(c, orgId, actor, action, entity, id, detail),
  });
  return { deliverInbound: api.deliverInbound, listInbound: api.listInbound, replayInbound: api.replayInbound, inboxTick: api.inboxTick };
}
