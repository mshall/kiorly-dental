import { DomainError } from "@kiorly/vertical-framework";
import { credentialExpiry } from "@kiorex/engines";
import { ident, oneOf, str } from "./core.ts";
import type { Op, Rec } from "./core.ts";
import { vr, view } from "./vrecords.ts";

/**
 * S12 staff licences and certificates on the shared engine (@kiorex/engines credentialExpiry). The credential number is kept, but never put in an event or a log line.
 * Verification is recorded by a named person, never inferred; self-verification and verifying an expired document are refused by the engine.
 * Only the alerts sit behind `dental.credential_alerts`; blocking an act on a missing or expired credential is a safety control and is never a flag (ADR-025).
 */
const MANAGE = ["dental.admin"];
const isoDay = (v: unknown, f: string) => { const s = str(v, f, 10); if (!/^\d{4}-\d{2}-\d{2}$/.test(s)) throw new DomainError("BAD_REQUEST", `${f} is YYYY-MM-DD`); return s; };
const masked = (c: credentialExpiry.Credential) => ({ ...c, number: c.number.length > 4 ? `••••${c.number.slice(-4)}` : "••••" });

export function staffWcApi(op: Op) {
  const record = op({ name: "credential-record", perm: MANAGE, write: true, entity: "credential" }, async (x, i: Rec) => {
    const c: credentialExpiry.Credential = { credentialId: ident(i.credentialId, "credentialId"), orgRef: x.orgId, staffRef: ident(i.staffRef, "staffRef"), kind: oneOf(i.kind, "kind", [...credentialExpiry.CREDENTIAL_KINDS]), issuer: str(i.issuer, "issuer", 120),
      number: str(i.number, "number", 60), status: "UNVERIFIED", ...(i.issuedOn ? { issuedOn: isoDay(i.issuedOn, "issuedOn") } : {}), ...(i.expiresOn ? { expiresOn: isoDay(i.expiresOn, "expiresOn") } : {}), ...(i.scope ? { scope: str(i.scope, "scope", 60) } : {}) };
    const r = await vr.put(x, "credential", c.credentialId, c, { state: c.status }); return { ...view(r), number: masked(c).number };
  });
  const verify = op({ name: "credential-verify", perm: MANAGE, write: true, entity: "credential" }, async (x, i: Rec) => {
    const r = await vr.get(x.c, x.orgId, "credential", ident(i.credentialId, "credentialId"), true);
    let c: credentialExpiry.Credential; try { c = credentialExpiry.verify(r.data as credentialExpiry.Credential, { verifierRef: x.p.userId, at: x.now, on: x.now.slice(0, 10) }); } catch (e) { throw new DomainError("CREDENTIAL_NOT_VERIFIABLE", (e as Error).message); }
    return { ...view(await vr.update(x, "credential", c.credentialId, c, { state: c.status })), number: masked(c).number };
  });
  const list = op({ name: "credential-list", perm: MANAGE }, async (x) => {
    const on = x.now.slice(0, 10);
    return { credentials: (await vr.list(x.c, x.orgId, "credential")).map((r) => { const c = r.data as credentialExpiry.Credential; return { ...masked(c), effectiveStatus: credentialExpiry.effectiveStatus(c, on) }; }) };
  });
  /** Due alerts for today (90, 60, 30, 7 days, expired), each with a dedupe key so a daily job raises it once. Recorded, not sent: messages go through the MessagingHub. */
  const alerts = op({ name: "credential-alerts", perm: MANAGE }, async (x) => {
    if (!x.flags.has("dental.credential_alerts")) throw new DomainError("FEATURE_DISABLED", "dental.credential_alerts is off");
    const creds = (await vr.list(x.c, x.orgId, "credential")).map((r) => r.data as credentialExpiry.Credential);
    return { on: x.now.slice(0, 10), alerts: credentialExpiry.expiryAlerts(creds, x.orgId, x.now.slice(0, 10)), sent: false };
  });
  return { credRecord: record, credVerify: verify, credList: list, credAlerts: alerts };
}
