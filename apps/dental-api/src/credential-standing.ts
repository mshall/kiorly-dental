import { randomUUID } from "node:crypto";
import { credentialExpiry } from "@kiorly/engines";
import { emitOutboxEvent } from "@kiorly/vertical-framework";
import type { Tx } from "./db.ts";
import { contractPort } from "./wire.ts";

/**
 * OB-30: a dentist's standing in the practice's own credential register (S12, @kiorly/engines credentialExpiry), as Radiology's credentialStanding does.
 * A lapsed licence restricts only that dentist's clinical writes; reads, front desk, billing and every other person carry on. The block is a safety control
 * (ADR-025): never behind a flag. Transition-safe: the register restricts only when it holds a licence that was verified and is now expired, suspended or
 * revoked with no valid one beside it; a dentist with no licence recorded yet, or only an unverified one, is unchanged (the session's credential still applies).
 */
export const CLINICAL_PERMS: ReadonlySet<string> = new Set(["dental.chart", "dental.sign", "dental.plan", "dental.treat", "dental.prescribe", "dental.imaging.request"]);
export const CLINICAL_RULE: credentialExpiry.RightRule = { right: "dental-clinical-practice", requires: [{ anyOf: ["PROFESSIONAL_LICENCE"] }] };
const LAPSED: ReadonlySet<credentialExpiry.CredentialStatus> = new Set(["EXPIRED", "SUSPENDED", "REVOKED"]);

export type Standing = { state: "ALLOWED" | "NOT_RECORDED" } | { state: "RESTRICTED"; reasons: string[]; lapsed: { credentialId: string; status: credentialExpiry.CredentialStatus; expiresOn?: string }[] };

export async function staffCredentials(c: Tx, orgId: string, staffRef: string): Promise<credentialExpiry.Credential[]> {
  return (await c.query("select data from vertical_records where org_id=$1 and kind='credential' and data->>'staffRef'=$2", [orgId, staffRef])).rows.map((r) => r.data as credentialExpiry.Credential);
}

export function clinicalStanding(creds: credentialExpiry.Credential[], orgId: string, staffRef: string, on: string): Standing {
  const licences = creds.filter((x) => x.kind === "PROFESSIONAL_LICENCE");
  const d = credentialExpiry.decideRight(CLINICAL_RULE, licences, { orgRef: orgId, staffRef, on });
  if (d.allowed) return { state: "ALLOWED" };
  const lapsed = licences.map((x) => ({ credentialId: x.credentialId, status: credentialExpiry.effectiveStatus(x, on), ...(x.expiresOn ? { expiresOn: x.expiresOn } : {}) })).filter((x) => LAPSED.has(x.status));
  return lapsed.length ? { state: "RESTRICTED", reasons: d.reasons, lapsed } : { state: "NOT_RECORDED" };
}

/**
 * ProviderCredentialStatusChanged (contracts 1.72.0; kiorly-dental is a declared producer), only when the practice's `dental.credential_events` is on
 * (launch-locked, OFF). Ids, codes and dates only: never the licence number, a name or a national id. Validated against the contract (strict in tests).
 */
export const FLAG_CREDENTIAL_EVENTS = "dental.credential_events";
const KIND: Record<credentialExpiry.CredentialKind, string> = { PROFESSIONAL_LICENCE: "PROFESSIONAL_LICENCE", SYNDICATE_REGISTRATION: "SYNDICATE_REGISTRATION", SPECIALTY_CERTIFICATE: "SPECIALTY_CERTIFICATE", RADIATION_SAFETY: "RADIATION_SAFETY", CPR_BLS: "OTHER", OTHER: "OTHER" };
// Kept local (LOCAL_ONLY): the Kiorly Dental webhook source accepts only the vertical events today (403 EVENT_NOT_PERMITTED for anything else), so routing
// this type would only dead-letter. It becomes routed once kiorly-marketplace adds it to DENTAL_SOURCE_EVENTS.
const ROUTED: ReadonlySet<string> = new Set<string>();
const AGGREGATES = { ProviderCredentialStatusChanged: ["ProviderCredential", "evidenceId"] as [string, string] };

export async function emitCredentialStatus(c: Tx, orgId: string, flags: Set<string>, cred: credentialExpiry.Credential, status: "VERIFIED" | "EXPIRING" | "EXPIRED" | "REVOKED",
  o: { at: string; actor: { type: "SYSTEM" | "PRODUCT"; ref?: string }; causationId?: string; dedupe: string }): Promise<"PENDING" | "LOCAL_ONLY" | "OFF"> {
  if (!flags.has(FLAG_CREDENTIAL_EVENTS)) return "OFF";
  const payload = {
    evidenceId: cred.credentialId, subjectType: "PROFESSIONAL", subjectRef: cred.staffRef, orgRef: orgId, product: "DENTAL", credentialKind: KIND[cred.kind] ?? "OTHER", status,
    ...(cred.expiresOn ? { validUntil: cred.expiresOn } : {}), verificationSource: "HUMAN", at: o.at, eventVersion: 1, correlationId: cred.credentialId,
    ...(o.causationId ? { causationId: o.causationId.slice(0, 128) } : {}), actor: { type: o.actor.type, ...(o.actor.ref ? { ref: o.actor.ref.slice(0, 128) } : {}) },
  };
  return emitOutboxEvent(c, { eventId: randomUUID(), name: "ProviderCredentialStatusChanged", version: "1", occurredAt: o.at, tenantId: orgId, idempotencyKey: `ProviderCredentialStatusChanged:${o.dedupe}`.slice(0, 200), payload },
    { aggregates: AGGREGATES, contract: contractPort, routed: ROUTED, strict: process.env.KX_CONTRACT_STRICT === "1" });
}
