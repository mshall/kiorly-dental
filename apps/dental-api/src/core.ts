import { createHash } from "node:crypto";
import { latestDob, dentalManifest, resolveDentalConfig } from "@kiorly/dental-domain";
import type { DobPrecision } from "@kiorly/dental-domain";
import type { DentalConfig, ImagingPort, PrescriptionPort } from "@kiorly/dental-domain";
import { DomainError, canonicalJson, resolveOperatingMode } from "@kiorly/vertical-framework";
import type { ResolvedMode } from "@kiorly/vertical-framework";
import { audit } from "./db.ts";
import { localDate } from "./clinic-time.ts";
import type { Db, Tx } from "./db.ts";
import type { Principal, TokenService } from "./auth.ts";
import { flagGate } from "@kiorly/engines";
import { flagBlockedByControlPlane } from "./flag-snapshot-cache.ts";
import { CLINICAL_PERMS, clinicalStanding, staffCredentials } from "./credential-standing.ts";

/** Messaging port (NotificationPort). Simulated in development; a real provider needs the provider go-live and the dental.messaging flag. */
export interface Notifier { mode: "simulated" | "real"; send(i: { idempotencyKey: string; patientRef: string; channel: string; locale: "en" | "ar"; templateKey: string; text: string }): Promise<{ providerRef: string }> }
export interface Deps { /** V6-B06: the one caller of /v1/site-service/* (kiorly-provider-services). Unset = the door answers 404. */ providerSite?: import("./provider-site.ts").SiteServiceCredential | null; /** Read-only status of connected sterilizers. No adapter exists yet: absent everywhere, and it never changes a record. */ sterilizerDevice?: { status(orgId: string): Promise<{ sterilizerId: string; phase: string; observedAt: string }[]> }; /** E10 blind-index key (KD_IDENTITY_KEY, 32+ characters) for patient identifier tokens. */ identityKey?: string; /** E20: the Kiorly marketplace reference feed connection (tests); default from KIORLY_REFERENCE_FEED_CLIENT_KEY / _SECRET and KIORLY_REFERENCE_FEED_URL or KIORLY_API_URL. */ referenceFeed?: import("./terminology.ts").FeedConn | null; referenceFetch?: typeof fetch; /** S08 provider replies to Kiorly marketplace reviews (KVF 1.11 reviewsClient): the Kiorly marketplace API origin and the practice's client key and webhook secret. */ kiorlyReviews?: { baseUrl: string; clientKey: string; secret: string; fetch?: typeof fetch }; /** contracts 1.63.0 survey links: Dental's client key toward Kiorly marketplace and the webhook secret Kiorly marketplace verifies sv1 tokens with (KD_KIORLY_CLIENT_KEY, KX_SECRET_DENTAL_WEBHOOK). Unset = review invitations carry no survey link. */ surveySigning?: { clientKey: string; secret: string }; /** S17: the deployment's TrueType font for shaped PDFs (KD_PDF_FONT_PATH) and the public base URL printed in the verification QR (KD_PUBLIC_URL). */ pdfFont?: import("@kiorly/engines").pdfDocument.Font; publicBaseUrl?: string; /** contracts 1.57.0 /vertical/v1: the Kiorly marketplace clients allowed to call (client key, HMAC secret from a secret reference). Empty = every call answers 401. */ verticalClients?: import("./vertical.ts").VerticalClient[]; /** S26: object store and malware scanner (engines objectStore); attachments stay in the database when absent. */ objects?: { store: import("@kiorly/engines").objectStore.ObjectStorePort; scanner: import("@kiorly/engines").providerMalware.MalwarePort }; /** KD_MODE=production: no simulated adapter or provider fixture may run. */ productionMode?: boolean; /** WS5 Kiorly Pay: signed product client, callback secrets (current, previous), verifier (@kiorly/contracts verifyWebhook). */ payClient?: import("@kiorly/vertical-framework").PayClientPort | null; payCallbackSecrets?: string[]; payVerify?: import("@kiorly/vertical-framework").CallbackVerifier; /** FINAL-GAP-12 E33 SaaS renewals: KD_BILLING_MODE, Kiorly Pay saved-method charge, SaaS merchant org, optional injected billing port (tests). */ billingMode?: () => string | undefined; chargeSavedMethod?: import("@kiorly/commerce-kernel").KiorlyPayChargeSavedMethod | null; saasOrgId?: string; subscriptionPolicyJson?: string; billing?: import("@kiorly/commerce-kernel").BillingChargePort; /** ADR-101 hub callback secrets (current, previous). */ commsCallbackSecrets?: string[]; db: Db; tokens: TokenService; /** Professional calendar: refuses a dentist who is busy elsewhere. Absent unless the sync is configured. */ calendarReserve?: ReturnType<typeof import("./calendar-sync.ts").calendarReserve>; imaging: ImagingPort; now: () => string; kiorlyReachable: () => boolean; notifier?: Notifier; prescriptions?: PrescriptionPort; /** E48: seal only audit rows older than this (default 5 minutes); tests set 0. */ auditSealMarginMs?: number; /** Provider layer (E47 E34): environment, injected transports (tests use recorded exchanges) and the secret source for "env:NAME" references. */ providerEnvironment?: "dev" | "test" | "staging" | "prod"; providerHttp?: import("@kiorly/engines").providers.HttpTransport; providerStream?: import("@kiorly/engines").providers.StreamTransport; providerSecrets?: Record<string, string | undefined> }
export type Rec = Record<string, any>;

/** A domain error that carries extra machine-readable fields (for example the flag key of FEATURE_DISABLED). */
export class GateError extends DomainError {
  readonly details: Record<string, unknown>;
  constructor(code: string, message: string, details: Record<string, unknown>) { super(code, message); this.details = details; }
}

export interface Ctx { c: Tx; p: Principal; orgId: string; now: string; key: string; org: Rec; flags: Set<string>; ents: Set<string>; mode: ResolvedMode; cfg(): Promise<DentalConfig> }
export interface OpSpec<I> {
  name: string;
  /** Any of these permission keys; "@KIORLY_ADMIN" means the platform-admin role; "@PATIENT" means a patient token that names its patient (patientRef). */
  perm: string[];
  write?: boolean;
  /** Sub-feature flag that gates only this operation's writes (the master flag `dental.enabled` gates every write). */
  flag?: string;
  /** Entitlement (plan add-on) required for this operation; without it the operation answers 403 FEATURE_DISABLED. */
  entitlement?: string;
  /** Record a read of sensitive data in the audit chain (ids only). */
  audit?: boolean;
  /** A read made of several queries that must agree with each other: runs in one repeatable-read transaction. */
  snapshot?: boolean;
  /** Admin plane (flags, entitlements, configuration): not blocked by the vertical being off, otherwise it could never be switched on. */
  admin?: boolean;
  entity?: string;
  org?: (i: I) => string;
}

const sha = (s: string) => createHash("sha256").update(s).digest("hex");
export const bad = (m: string) => new DomainError("BAD_REQUEST", m);
export const notFound = (what: string) => new DomainError("NOT_FOUND", what);
export function ident(v: unknown, n: string): string { if (typeof v === "string" && /^[A-Za-z0-9_.:~-]{1,80}$/.test(v)) return v; throw bad(`${n} must be 1 to 80 characters of letters, digits and _ . : ~ -`); }
export function str(v: unknown, n: string, max = 500): string { if (typeof v === "string" && v.trim() && v.length <= max) return v; throw bad(`${n} is required (text up to ${max} characters)`); }
export function num(v: unknown, n: string): number { if (typeof v === "number" && Number.isFinite(v)) return v; throw bad(`${n} must be a number`); }
export function arr<T = unknown>(v: unknown, n: string): T[] { if (Array.isArray(v)) return v as T[]; throw bad(`${n} must be a list`); }
export function oneOf<T extends string>(v: unknown, n: string, allowed: readonly T[]): T { if (typeof v === "string" && (allowed as readonly string[]).includes(v)) return v as T; throw bad(`${n} must be one of ${allowed.join(", ")}`); }
export function obj(v: unknown, n: string): Rec { if (v && typeof v === "object" && !Array.isArray(v)) return v as Rec; throw bad(`${n} must be an object`); }
export const isoDate = (v: unknown, n: string): string => { const s = str(v, n, 40); if (Number.isNaN(Date.parse(s))) throw bad(`${n} must be a date-time`); return s; };

export type Table = "exams" | "perio_charts" | "plans" | "work_orders" | "sterilizer_cycles" | "instrument_packs" | "chairs" | "equipment" | "imaging_requests" | "patients" | "appointments" | "notes" | "consent_templates" | "consents" | "prescriptions" | "invoices" | "claims" | "recalls" | "specialty_records";
export async function row(c: Tx, t: Table, orgId: string, id: string, lock = false): Promise<Rec> {
  const r = await c.query(`select * from ${t} where org_id=$1 and ${t === "patients" ? "patient_ref" : "id"}=$2${lock ? " for update" : ""}`, [orgId, id]);
  if (!r.rowCount) throw notFound(`${t} ${id}`);
  return r.rows[0] as Rec;
}
export function checkRev(r: Rec, expected: unknown): void {
  if (expected !== undefined && expected !== r.rv) throw new DomainError("VERSION_CONFLICT", `expected revision ${String(expected)}, record is at ${String(r.rv)}`);
}
export async function loadConfig(c: Tx, orgId: string): Promise<DentalConfig> {
  const r = await c.query("select distinct on (layer) layer, value from config where org_id=$1 and key='dental' order by layer, version desc", [orgId]);
  const by: Rec = Object.fromEntries(r.rows.map((x) => [x.layer, x.value]));
  return resolveDentalConfig(by.MARKET, by.ORGANIZATION);
}
/** Gap-free per-organisation counter (invoice numbers). Locked by the row, so two concurrent invoices never share a number. */
export async function nextCounter(c: Tx, orgId: string, name: string): Promise<number> {
  const r = await c.query("insert into org_counters(org_id,name,value) values($1,$2,1) on conflict (org_id,name) do update set value=org_counters.value+1 returning value", [orgId, name]);
  return r.rows[0].value as number;
}
/** The calendar day in the practice's own time zone (the business day), for "today" and for dating a stored instant. */
export const clinicDay = async (x: Ctx, iso: string = x.now): Promise<string> => localDate(iso, (await x.cfg()).timezone);
/** A Postgres `date` arrives as local midnight; read the calendar day back in local time so it never shifts with the server's time zone. */
export const dateOnly = (d: Date): string => `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, "0")}-${String(d.getDate()).padStart(2, "0")}`;
/** The patient must exist. Returns the latest date of birth consistent with the recorded one, which is what an age limit is checked against. */
export async function patientDob(c: Tx, orgId: string, ref: string): Promise<string> {
  const r = await row(c, "patients", orgId, ref).catch(() => { throw notFound(`patient ${ref}`); });
  return latestDob(dateOnly(r.dob as Date), r.dob_precision as DobPrecision);
}

/**
 * E06 on the shared engine (G-P1-04): the organisation's flag rows become a flag snapshot evaluated by @kiorly/engines `flagGate`, so Dental follows the same rules
 * as every product: a row turns a flag on or off; with no row it follows the manifest default (only ordinary capabilities default on); a launch-locked flag is on
 * only with gate evidence recorded; a flag whose dependency is off is off. A key the manifest does not declare keeps the row's value.
 */
/**
 * GA activation (founder decision 4 Dec 2026, "Keep the gate"): Kiorly Dental is available to every practice with the dental.access entitlement; it opens for
 * clinical work once gate GDN1 (clinical safety review by a credentialed dentist) is recorded for that practice by a Kiorly admin. The evidence lives in one
 * place, the flag_state row of dental.enabled (gate_evidence, updated_by, updated_at). While the review is pending, patient and clinical writes are refused.
 */
export type ActivationState = "NOT_ENTITLED" | "PENDING_CLINICAL_SAFETY_REVIEW" | "ACTIVE";
export const ACTIVATION_GATE = { gate: "GDN1", description: "Clinical safety review by a credentialed dentist, recorded by a Kiorly admin" } as const;
export function activationOf(rows: { key: string; enabled: boolean; gate_evidence?: string | null; updated_by?: string; updated_at?: Date | string }[], ents: Iterable<string>) {
  const r = rows.find((x) => x.key === "dental.enabled"); const entitled = [...ents].includes("dental.access");
  const active = !!(r?.enabled && r.gate_evidence);
  const state: ActivationState = !entitled ? "NOT_ENTITLED" : active ? "ACTIVE" : "PENDING_CLINICAL_SAFETY_REVIEW";
  const evidence = active ? { reference: r!.gate_evidence!, recordedBy: r!.updated_by ?? null, recordedAt: r!.updated_at ? new Date(r!.updated_at).toISOString() : null } : null;
  return { state, ...ACTIVATION_GATE, evidence };
}

export function effectiveFlags(rows: { key: string; enabled: boolean; gate_evidence?: string | null }[]): Set<string> {
  // engines 0.13.1: a flag with a contracts orgScope (Clinic editions or packs) is OFF outside it. No Dental flag is scoped in contracts 1.57.0; a Dental
  // organisation has no Clinic edition or pack, so a scoped flag added to the manifest would evaluate OFF here (fail closed), never ON by accident.
  const defs = dentalManifest.featureFlags.map((f) => { const sc = (f as { orgScope?: flagGate.OrgScope }).orgScope; return { key: f.key, dependsOn: ((f as { dependsOn?: string[] }).dependsOn ?? []) as readonly string[], launchLocked: !!f.launchLocked, ...(sc ? { orgScope: sc } : {}) }; });
  const byKey = new Map(rows.map((r) => [r.key, r]));
  const snapshot: flagGate.FlagSnapshot = { product: "kiorly-dental", version: 1, generatedAt: "1970-01-01T00:00:00.000Z", flags: dentalManifest.featureFlags.map((f) => {
    // stage-1 last-known-good cache: the control-plane snapshot can only restrict (global/market OFF, gate not satisfied, cold or expired launch-locked); standalone = never blocks
    const r = byKey.get(f.key); const on = (r ? r.enabled : !!f.defaultOn) && !flagBlockedByControlPlane(f.key, !!f.launchLocked);
    return { key: f.key, launchLocked: !!f.launchLocked, gateSatisfied: !f.launchLocked || !!r?.gate_evidence, values: { orgs: { org: on ? "ON" : "OFF" } } };
  }) };
  const on = new Set<string>(defs.filter((d) => flagGate.isEnabled(snapshot, defs, d.key, { orgId: "org", edition: "DENTAL", packs: [] })).map((d) => d.key));
  for (const r of rows) if (!defs.some((d) => d.key === r.key) && r.enabled && !flagBlockedByControlPlane(r.key, false)) on.add(r.key);
  return on;
}
export const KNOWN_FLAGS = dentalManifest.featureFlags.map((f) => f.key);
export const KNOWN_ENTITLEMENTS = dentalManifest.entitlements.map((e) => e.key);
const PERMS = new Set(dentalManifest.permissions.map((p) => p.key));

/**
 * One operation = one transaction. Gates, in order: tenant (RLS) context, vertical availability (writes only: OFF never hides data),
 * sub-feature flag (that operation's writes only), permission, then idempotency replay, the handler, command record and audit.
 * Authentication happens before this, in the HTTP layer. Safety controls (sterilization release, disinfection, consent, guardian,
 * pregnancy) are inside the domain functions and have no flag: nothing here can switch them.
 */
export function makeOp(d: Deps) {
  return function op<I, R>(spec: OpSpec<I>, fn: (x: Ctx, i: I) => Promise<R>): (p: Principal, i: I, key?: string) => Promise<R> {
    for (const q of spec.perm) if (q !== "@KIORLY_ADMIN" && q !== "@PATIENT" && !PERMS.has(q)) throw new Error(`operation ${spec.name} uses a permission outside the manifest: ${q}`);
    return async (p, i, key = "") => {
      const orgId = spec.org ? spec.org(i) : p.orgId;
      if (orgId !== p.orgId && p.role !== "KIORLY_ADMIN") throw new DomainError("FORBIDDEN", "another organisation");
      const snapshot = !!spec.snapshot && !spec.write;
      let readAudit: ((c: Tx) => Promise<void>) | undefined;
      const result = await d.db.tenant(orgId, async (c) => {
        if (spec.write) {
          if (!key) throw new DomainError("IDEMPOTENCY_KEY_REQUIRED", "writes need an Idempotency-Key");
          await c.query("select pg_advisory_xact_lock(hashtext($1))", [`cmd:${orgId}:${key}`]);
        }
        const o = (await c.query("select * from organizations where id=$1", [orgId])).rows[0] as Rec | undefined;
        if (!o) throw notFound("organization");
        const flags = effectiveFlags((await c.query("select key, enabled, gate_evidence from flag_state where org_id=$1", [orgId])).rows);
        const ents = (await c.query("select key from entitlements where org_id=$1 and granted", [orgId])).rows.map((r) => r.key as string);
        const entSet = new Set<string>(ents);
        const sw = !!o.marketplace_enabled;
        const mode = resolveOperatingMode(dentalManifest, {
          structure: o.structure, kiorly: o.kiorly, country: o.country, grantedEntitlements: ents, enabledFlags: [...flags],
          hostOrganizationVerticals: o.host_verticals, marketplaceSwitches: { organization: sw, branch: sw, department: sw, service: sw }, kiorlyReachable: d.kiorlyReachable(),
        });
        if (spec.write && !spec.admin) {
          if (!mode.verticalAvailable) throw new GateError("FEATURE_DISABLED", "Kiorly Dental is not available for this organisation", { key: "dental.enabled", scope: "org", reasons: mode.unavailableReasons });
          if (spec.entitlement && !entSet.has(spec.entitlement)) throw new GateError("FEATURE_DISABLED", `${spec.entitlement} is not part of this organisation's plan`, { key: spec.entitlement, scope: "entitlement" });
          if (spec.flag && !flags.has(spec.flag)) throw new GateError("FEATURE_DISABLED", `${spec.flag} is off for this organisation`, { key: spec.flag, scope: "org" });
        }
        if (!spec.perm.some((q) => (q === "@KIORLY_ADMIN" ? p.role === "KIORLY_ADMIN" : q === "@PATIENT" ? p.role === "PATIENT" && typeof p.patientRef === "string" && p.patientRef.length > 0 : p.role !== "PATIENT" && p.permissions.includes(q)))) throw new DomainError("FORBIDDEN", `missing ${spec.perm.join(" or ")}`);
        // OB-30: a lapsed licence in the practice's register restricts only this dentist's clinical writes (safety control, never a flag; ADR-025)
        if (spec.write && !spec.admin && p.role === "STAFF" && spec.perm.some((q) => CLINICAL_PERMS.has(q))) {
          const st = clinicalStanding(await staffCredentials(c, orgId, p.userId), orgId, p.userId, localDate(d.now(), (await loadConfig(c, orgId)).timezone));
          if (st.state === "RESTRICTED") throw new GateError("CREDENTIAL_LAPSED", "your professional licence in this practice's register has lapsed: clinical work is restricted until a renewed licence is verified", { key: "credential", scope: "staff", reasons: st.reasons, lapsed: st.lapsed });
        }
        const hash = sha(spec.name + canonicalJson(i ?? null));
        if (spec.write) {
          const prev = await c.query("select req_hash, result from commands where org_id=$1 and key=$2", [orgId, key]);
          if (prev.rowCount) {
            if (prev.rows[0].req_hash !== hash) throw new DomainError("IDEMPOTENCY_KEY_REUSED", "this Idempotency-Key was used for a different request");
            return prev.rows[0].result as R;
          }
        }
        let cfg: Promise<DentalConfig> | undefined;
        const x: Ctx = { c, p, orgId, now: d.now(), key, org: o, flags, ents: entSet, mode, cfg: () => (cfg ??= loadConfig(c, orgId)) };
        const r = await fn(x, i);
        if (!spec.write && spec.audit) {
          // the audit chain reads the newest hash, so it never runs inside an older snapshot: a snapshot read is recorded right after, before anything is answered
          readAudit = (ac) => audit(ac, orgId, p.userId, `read:${spec.name}`, spec.entity ?? spec.name, String((i as Rec | undefined)?.patientRef ?? (i as Rec | undefined)?.id ?? "-"), {});
          if (!snapshot) await readAudit(c);
        }
        if (spec.write) {
          await c.query("insert into commands(org_id,key,req_hash,result) values($1,$2,$3,$4)", [orgId, key, hash, JSON.stringify(r ?? null)]);
          await audit(c, orgId, p.userId, spec.name, spec.entity ?? spec.name, String((r as Rec | undefined)?.id ?? "-"), { key });
        }
        return r;
      }, snapshot ? "snapshot" : "default");
      if (snapshot && readAudit) await d.db.tenant(orgId, readAudit);
      return result;
    };
  };
}
export type Op = ReturnType<typeof makeOp>;

/** Chart reads under restrictChartReads: viewing the practice is not enough, a clinical permission is. */
export async function assertChartRead(x: Ctx): Promise<void> {
  if (!(await x.cfg()).restrictChartReads) return;
  if (!["dental.chart", "dental.treat", "dental.sign", "dental.assist"].some((p) => x.p.permissions.includes(p))) throw new DomainError("FORBIDDEN", "charts are limited to clinical staff in this practice");
}
