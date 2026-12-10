import { DomainError } from "@kiorly/vertical-framework";
import { localDate } from "./clinic-time.ts";
import { credentialExpiry } from "@kiorex/engines";
import { loadConfig, clinicDay, effectiveFlags, ident, oneOf, str } from "./core.ts";
import type { Deps, Op, Rec } from "./core.ts";
import { clinicalStanding, emitCredentialStatus, staffCredentials } from "./credential-standing.ts";
import { vr, view } from "./vrecords.ts";

/**
 * S12 staff licences and certificates on the shared engine (@kiorex/engines credentialExpiry). The credential number is kept, but never put in an event or a log line.
 * Verification is recorded by a named person, never inferred; self-verification and verifying an expired document are refused by the engine.
 * Only the alerts sit behind `dental.credential_alerts`; blocking an act on a missing or expired credential is a safety control and is never a flag (ADR-025).
 * OB-30: four eyes (the admin who entered a credential cannot verify it), revoke with a reason, a lapsed licence restricts that dentist's clinical writes
 * (credential-standing.ts, enforced in core.ts), and ProviderCredentialStatusChanged events (VERIFIED, REVOKED, EXPIRING, EXPIRED) behind dental.credential_events.
 */
type StaffCred = credentialExpiry.Credential & { enteredBy?: string; revokedReason?: string };
const MANAGE = ["dental.admin"];
const isoDay = (v: unknown, f: string) => { const s = str(v, f, 10); if (!/^\d{4}-\d{2}-\d{2}$/.test(s)) throw new DomainError("BAD_REQUEST", `${f} is YYYY-MM-DD`); return s; };
const masked = (c: credentialExpiry.Credential) => ({ ...c, number: c.number.length > 4 ? `••••${c.number.slice(-4)}` : "••••" });

export function staffWcApi(op: Op, d: Deps) {
  const record = op({ name: "credential-record", perm: MANAGE, write: true, entity: "credential" }, async (x, i: Rec) => {
    const c: StaffCred = { credentialId: ident(i.credentialId, "credentialId"), orgRef: x.orgId, staffRef: ident(i.staffRef, "staffRef"), kind: oneOf(i.kind, "kind", [...credentialExpiry.CREDENTIAL_KINDS]), issuer: str(i.issuer, "issuer", 120),
      number: str(i.number, "number", 60), status: "UNVERIFIED", enteredBy: x.p.userId, ...(i.issuedOn ? { issuedOn: isoDay(i.issuedOn, "issuedOn") } : {}), ...(i.expiresOn ? { expiresOn: isoDay(i.expiresOn, "expiresOn") } : {}), ...(i.scope ? { scope: str(i.scope, "scope", 60) } : {}) };
    const r = await vr.put(x, "credential", c.credentialId, c, { state: c.status }); return { ...view(r), number: masked(c).number };
  });
  const verify = op({ name: "credential-verify", perm: MANAGE, write: true, entity: "credential" }, async (x, i: Rec) => {
    const r = await vr.get(x.c, x.orgId, "credential", ident(i.credentialId, "credentialId"), true);
    const cur = r.data as StaffCred;
    if (cur.enteredBy && cur.enteredBy === x.p.userId) throw new DomainError("FOUR_EYES_REQUIRED", "the person who entered a credential cannot verify it");
    if (cur.status !== "UNVERIFIED") throw new DomainError("INVALID_TRANSITION", `a ${cur.status} credential is not verified again`);
    let c: StaffCred; try { c = { ...credentialExpiry.verify(cur, { verifierRef: x.p.userId, at: x.now, on: await clinicDay(x) }), ...(cur.enteredBy ? { enteredBy: cur.enteredBy } : {}) }; } catch (e) { throw new DomainError("CREDENTIAL_NOT_VERIFIABLE", (e as Error).message); }
    const out = { ...view(await vr.update(x, "credential", c.credentialId, c, { state: c.status })), number: masked(c).number };
    await emitCredentialStatus(x.c, x.orgId, x.flags, c, "VERIFIED", { at: x.now, actor: { type: "PRODUCT", ref: x.p.userId }, causationId: x.key, dedupe: `${c.credentialId}:VERIFIED:${x.now}` });
    return out;
  });
  /** Revoke (withdrawn by the issuer, or recorded in error): a reason is required; the dentist's clinical writes are restricted while no other licence is valid. */
  const revoke = op({ name: "credential-revoke", perm: MANAGE, write: true, entity: "credential" }, async (x, i: Rec) => {
    const r = await vr.get(x.c, x.orgId, "credential", ident(i.credentialId, "credentialId"), true); const cur = r.data as StaffCred;
    if (cur.status === "REVOKED") throw new DomainError("INVALID_TRANSITION", "the credential is already revoked");
    const c: StaffCred = { ...cur, status: "REVOKED", revokedReason: str(i.reason, "reason", 300) };
    const out = { ...view(await vr.update(x, "credential", c.credentialId, c, { state: c.status })), number: masked(c).number };
    await emitCredentialStatus(x.c, x.orgId, x.flags, c, "REVOKED", { at: x.now, actor: { type: "PRODUCT", ref: x.p.userId }, causationId: x.key, dedupe: `${c.credentialId}:REVOKED` });
    return out;
  });
  /** A dentist's standing today: ALLOWED, NOT_RECORDED (no licence in the register yet: unchanged behaviour) or RESTRICTED with the lapsed licences. */
  const standing = op({ name: "credential-standing", perm: MANAGE }, async (x, i: Rec) => {
    const staffRef = ident(i.staffRef, "staffRef"); const on = await clinicDay(x); return { staffRef, on, ...clinicalStanding(await staffCredentials(x.c, x.orgId, staffRef), x.orgId, staffRef, on) };
  });
  const list = op({ name: "credential-list", perm: MANAGE }, async (x) => {
    const on = await clinicDay(x);
    return { credentials: (await vr.list(x.c, x.orgId, "credential")).map((r) => { const c = r.data as credentialExpiry.Credential; return { ...masked(c), effectiveStatus: credentialExpiry.effectiveStatus(c, on) }; }) };
  });
  /** Due alerts for today (90, 60, 30, 7 days, expired), each with a dedupe key so a daily job raises it once. Recorded, not sent: messages go through the MessagingHub. */
  const alerts = op({ name: "credential-alerts", perm: MANAGE }, async (x) => {
    if (!x.flags.has("dental.credential_alerts")) throw new DomainError("FEATURE_DISABLED", "dental.credential_alerts is off");
    const creds = (await vr.list(x.c, x.orgId, "credential")).map((r) => r.data as credentialExpiry.Credential);
    const on = await clinicDay(x); return { on, alerts: credentialExpiry.expiryAlerts(creds, x.orgId, on), sent: false };
  });
  /**
   * Daily: for each practice with dental.credential_events on, EXPIRING (a renewal threshold crossed: 90, 60, 30, 7 days) and EXPIRED events, each once
   * (the outbox idempotency key carries the engine's dedupe key). Nothing is emitted while the flag is off. Wired in main.ts with KD_CREDENTIAL_SWEEP.
   */
  async function credentialSweep(): Promise<{ orgs: number; emitted: number }> {
    const orgs = (await d.db.system(async (c) => (await c.query("select distinct org_id from vertical_records where kind='credential'")).rows)).map((r) => r.org_id as string);
    let emitted = 0; const at = d.now();
    for (const orgId of orgs) await d.db.tenant(orgId, async (c) => {
      const flags = effectiveFlags((await c.query("select key, enabled, gate_evidence from flag_state where org_id=$1", [orgId])).rows);
      if (!flags.has("dental.credential_events")) return;
      const on = localDate(at, (await loadConfig(c, orgId)).timezone);
      const creds = (await c.query("select data from vertical_records where org_id=$1 and kind='credential'", [orgId])).rows.map((r) => r.data as StaffCred).filter((x) => x.status === "VERIFIED");
      for (const a of credentialExpiry.expiryAlerts(creds, orgId, on)) {
        const cred = creds.find((x) => x.credentialId === a.credentialId); if (!cred) continue;
        const s = await emitCredentialStatus(c, orgId, flags, cred, a.level === "EXPIRED" ? "EXPIRED" : "EXPIRING", { at, actor: { type: "SYSTEM", ref: "system:credential-sweep" }, dedupe: a.dedupeKey });
        if (s !== "OFF") emitted++;
      }
    });
    return { orgs: orgs.length, emitted };
  }
  return { credRecord: record, credVerify: verify, credRevoke: revoke, credStanding: standing, credList: list, credAlerts: alerts, credentialSweep };
}
