/**
 * Mode B: standalone Dental asks to join Kiorly marketplace (ADR-040).
 * Intake kind = DENTAL (no partner handshake credentials — marketplace listing path).
 */
import { createCipheriv, createDecipheriv, createHash, createHmac, randomBytes } from "node:crypto";
import { INTAKE_PATH, enrolmentIdOf, newIntakeNonce, signIntakeRequest } from "@kiorly/contracts";
import { providerOnboarding } from "@kiorly/engines";
import { DomainError } from "@kiorly/vertical-framework";
import type { Ctx, Deps, Op, Rec } from "./core.ts";
import { canRequest, computeDentalSteps, progressPct, type ConnectStatus, type ConnectStep } from "./kiorly-connect.logic.ts";
import { withKiorlyEnv } from "./env-alias.ts";
import { breakerFetch, MarketplaceCircuitOpenError } from "./marketplace-breaker.ts";

/**
 * Provider policy advice from the shared engine (OB-30, @kiorly/engines 0.14.0 providerOnboarding.adviceFor): one mapping for every
 * product. Verification stays FIXTURE here (never approves a real provider), a human decision is always required, and the
 * government registry stays AWAITING_HUMAN_CONFIRMATION. Dentists map to the Dental Syndicate credential (N-5, NEEDS_COUNSEL_REVIEW).
 */
function dentalProviderPolicy(input: { market?: string; status: ConnectStatus; termsAccepted: boolean; licenceRecorded: boolean }) {
  const marketplaceIntent = ["REQUESTED", "CHANGES_REQUESTED", "APPROVED", "PAUSED"].includes(input.status);
  return providerOnboarding.adviceFor({
    verticals: ["DENTAL"], market: input.market ?? "EG", organizationType: "SINGLE_BRANCH",
    operatingMode: marketplaceIntent ? "KIOREX_MARKETPLACE" : "KIORLY_STANDALONE", status: "CONFIGURATION_IN_PROGRESS",
    verification: {
      verificationMode: "FIXTURE", tasks: input.licenceRecorded ? { professional_licence: "SUBMITTED" } : {},
      agreementsSigned: input.termsAccepted, subscriptionReady: true, payReady: false, workspaceProvisioned: true, marketplaceEligible: marketplaceIntent,
    },
  });
}

const CFG_KEY = "kiorex_connect";
const TERMS = "2026-12";
type Doc = {
  status: ConnectStatus;
  terms?: { at: string; userId: string; version: string };
  payoutLabel?: string;
  licenceRecorded?: boolean;
  request?: { id: string; submittedAt: string };
  intakeKeyEnc?: string;
  kiorex?: { status: string; at: string };
  contactEmail?: string;
};

/**
 * Key for the Connect status token and the sealed intake key. In production (KD_MODE=production) it must be INTEGRATION_KEK of 32+ characters: without it
 * Connect fails closed (SECRETS_NOT_CONFIGURED) instead of using the development key, which is public in this repository. Development keeps the fallback.
 */
const DEV_KEK = "dev-kek-change-me-dev-kek-change-me!";
export const connectKek = (env: Record<string, string | undefined> = process.env): string => {
  const k = env.INTEGRATION_KEK;
  if (env.KD_MODE === "production") { if (!k || k.length < 32 || k === DEV_KEK) throw new DomainError("SECRETS_NOT_CONFIGURED", "Kiorly Connect needs INTEGRATION_KEK (32+ characters) in production"); return k; }
  return k ?? DEV_KEK;
};
const kek = () => connectKek();
/** v2: AES-256-GCM under the key (the intake key is unreadable without it). v1 (base64 plus an HMAC tag: integrity only, readable) is still opened, never written. */
const seal = (s: string) => {
  const k = createHash("sha256").update(kek()).digest(); const iv = randomBytes(12);
  const c = createCipheriv("aes-256-gcm", k, iv); const ct = Buffer.concat([c.update(s, "utf8"), c.final()]);
  return `v2.${iv.toString("base64url")}.${ct.toString("base64url")}.${c.getAuthTag().toString("base64url")}`;
};
export const sealForTest = (s: string) => seal(s);
export const unseal = (enc: string): string | undefined => {
  const p = enc.split(".");
  if (p.length !== 4) return undefined;
  const k = createHash("sha256").update(kek()).digest();
  if (p[0] === "v2") {
    try { const d = createDecipheriv("aes-256-gcm", k, Buffer.from(p[1]!, "base64url")); d.setAuthTag(Buffer.from(p[3]!, "base64url")); return Buffer.concat([d.update(Buffer.from(p[2]!, "base64url")), d.final()]).toString("utf8"); } catch { return undefined; }
  }
  if (p[0] !== "v1") return undefined;
  const s = Buffer.from(p[2]!, "base64url").toString("utf8");
  const tag = createHmac("sha256", k).update(s).digest("base64url");
  return tag === p[3] ? s : undefined;
};
const isEnrolment = (code: unknown): code is string => typeof code === "string" && !!enrolmentIdOf(code);
const marketplaceHost = () => (withKiorlyEnv(process.env).KIORLY_BASE_URL ?? withKiorlyEnv(process.env).KIORLY_API_URL ?? "http://localhost:4000").replace(/\/+$/, "").replace(/\/api\/v1$/, "");
const deriveStatusToken = (orgId: string) => createHmac("sha256", createHash("sha256").update(kek()).digest()).update(`kiorex-connect-status:${orgId}`).digest("base64url");

/**
 * DS-2 SP-6: the Connect intake POST is Dental's non-essential marketplace call (a dentist can retry it; care and billing never wait on it).
 * It goes through the shared timeout + circuit breaker (marketplace-breaker.ts). While the circuit is open the call fails fast and the request
 * answers PROVIDER_ERROR honestly ("temporarily unavailable") without touching the network; nothing is recorded as REQUESTED in that case.
 */
export async function postConnectIntake(url: string, init: { headers: Record<string, string>; body: string }, deps: { fetchImpl?: typeof fetch; now?: () => number; threshold?: number; cooldownMs?: number } = {}): Promise<Response> {
  try {
    return await breakerFetch("CONNECT_INTAKE", url, { method: "POST", headers: init.headers, body: init.body, timeoutMs: 8_000 }, deps);
  } catch (e) {
    if (e instanceof MarketplaceCircuitOpenError) throw new DomainError("PROVIDER_ERROR", "Kiorly marketplace is temporarily unavailable; try again shortly");
    throw new DomainError("PROVIDER_ERROR", "Kiorly could not be reached");
  }
}

export function marketplaceConnectApi(d: Deps, op: Op) {
  const load = async (c: { query: (sql: string, a?: unknown[]) => Promise<{ rows: Rec[] }> }, orgId: string): Promise<Doc> => {
    const r = await c.query("select value from config where org_id=$1 and key=$2 order by version desc limit 1", [orgId, CFG_KEY]);
    return (r.rows[0]?.value as Doc | undefined) ?? { status: "STANDALONE" };
  };
  /**
   * D-0 fix (verification 2026-12-04): writes save and read back INSIDE the calling op's transaction. Before, each write op called `save` as a second op,
   * which opened a new pooled transaction and waited on the same `cmd:<org>:<key>` advisory lock the caller held: every Connect write deadlocked.
   */
  const save = async (x: Ctx, next: Doc): Promise<Doc> => {
    const ver = ((await x.c.query("select coalesce(max(version),0)::int v from config where org_id=$1 and key=$2 and layer='ORGANIZATION'", [x.orgId, CFG_KEY])).rows[0].v as number) + 1;
    await x.c.query("insert into config(org_id,key,layer,version,value,created_by,reason) values($1,$2,'ORGANIZATION',$3,$4,$5,$6)", [x.orgId, CFG_KEY, ver, JSON.stringify(next), x.p.userId, "kiorex_connect"]);
    return next;
  };

  const viewOf = async (x: Ctx) => {
    const doc = await load(x.c, x.orgId);
    const status: ConnectStatus = x.org.kiorex === "CONNECTED" && !doc.request ? "APPROVED" : doc.status;
    const chairs = Number((await x.c.query("select count(*)::int n from chairs where org_id=$1 and status='ACTIVE'", [x.orgId])).rows[0]?.n ?? 0);
    const fees = (await x.c.query("select value from config where org_id=$1 and key='price_list' order by version desc limit 1", [x.orgId])).rows[0]?.value as { pricesMinor?: Record<string, number> } | undefined;
    const priced = Object.keys(fees?.pricesMinor ?? {}).length;
    const steps = computeDentalSteps({
      status,
      chairs,
      pricedProcedures: priced,
      licenceRecorded: !!doc.licenceRecorded,
      termsAccepted: !!doc.terms,
      payoutLabel: !!doc.payoutLabel,
      liveOnKiorly: status === "APPROVED",
    });
    return {
      status,
      progress: progressPct(steps),
      canRequest: canRequest(steps, status),
      steps,
      kiorex: doc.kiorex ?? null,
      requestId: doc.request?.id ?? null,
      enrolmentCodeRequired: !doc.intakeKeyEnc,
      termsVersion: TERMS,
      payoutLabel: doc.payoutLabel ?? null,
      terms: doc.terms ? { at: doc.terms.at, version: doc.terms.version } : null,
      licenceRecorded: !!doc.licenceRecorded,
      kind: "DENTAL" as const,
      providerPolicy: dentalProviderPolicy({
        market: String(x.org.country ?? "EG"),
        status,
        termsAccepted: !!doc.terms,
        licenceRecorded: !!doc.licenceRecorded,
      }),
    };
  };
  const get = op({ name: "kiorex-connect-get", perm: ["dental.admin"] }, async (x) => viewOf(x));

  const acceptTerms = op({ name: "kiorex-connect-terms", perm: ["dental.admin"], write: true, admin: true, entity: "kiorex-connect" }, async (x, i: Rec) => {
    if (String(i.version ?? "") !== TERMS) throw new DomainError("BAD_REQUEST", "Reload: terms version changed");
    const doc = await load(x.c, x.orgId);
    await save(x, { ...doc, status: doc.status === "STANDALONE" ? "CONSENTED" : doc.status, terms: { at: new Date().toISOString(), userId: x.p.userId, version: TERMS } });
    return viewOf(x);
  });

  const setPayout = op({ name: "kiorex-connect-payout", perm: ["dental.admin"], write: true, admin: true, entity: "kiorex-connect" }, async (x, i: Rec) => {
    const label = String(i.label ?? "").trim();
    if (label.length < 2 || label.length > 40) throw new DomainError("BAD_REQUEST", "Enter a short payout label (2–40 characters)");
    if (/\d{6,}/.test(label.replace(/[\s-]/g, ""))) throw new DomainError("BAD_REQUEST", "Bank account numbers are never stored here");
    const doc = await load(x.c, x.orgId);
    await save(x, { ...doc, payoutLabel: label });
    return viewOf(x);
  });

  const markLicence = op({ name: "kiorex-connect-licence", perm: ["dental.admin"], write: true, admin: true, entity: "kiorex-connect" }, async (x) => {
    const doc = await load(x.c, x.orgId);
    await save(x, { ...doc, licenceRecorded: true });
    return viewOf(x);
  });

  const request = op({ name: "kiorex-connect-request", perm: ["dental.admin"], write: true, admin: true, entity: "kiorex-connect" }, async (x, i: Rec) => {
    kek(); // fail closed before anything is generated or sent
    const state = await viewOf(x);
    const doc0 = await load(x.c, x.orgId);
    if (!state.canRequest && state.status !== "REQUESTED") throw new DomainError("CONFLICT", "Finish every required Connect step first");
    const code = typeof i.enrolmentCode === "string" ? i.enrolmentCode.trim() : undefined;
    const intakeKey = doc0.intakeKeyEnc ? unseal(doc0.intakeKeyEnc) : undefined;
    if (code && !isEnrolment(code)) throw new DomainError("BAD_REQUEST", "Enrolment code is not valid");
    if (!code && !intakeKey) throw new DomainError("CONFLICT", "Enter the enrolment code Kiorly gave you");
    const body = JSON.stringify({
      nonce: newIntakeNonce(),
      statusToken: deriveStatusToken(x.orgId),
      kind: "DENTAL",
      orgRef: x.orgId,
      name: String(x.org.name ?? x.orgId),
      market: String(x.org.country ?? "EG"),
      locale: "en",
      contactEmail: i.contactEmail ?? doc0.contactEmail,
      readiness: {
        operatingMode: "KIOREX_MARKETPLACE",
        documents: { licence: !!doc0.licenceRecorded },
        termsAcceptedAt: doc0.terms?.at,
        termsVersion: doc0.terms?.version,
        steps: (state.steps as ConnectStep[]).map((s) => ({ key: s.key, status: s.status })),
      },
    });
    const ts = Math.floor(Date.now() / 1000);
    const headers = signIntakeRequest({ secret: code ?? intakeKey!, body, timestamp: ts, enrolmentCode: code });
    const res = await postConnectIntake(`${marketplaceHost()}/api/v1${INTAKE_PATH}`, { headers, body });
    if (!res.ok) {
      throw new DomainError(res.status === 401 ? "INVALID_SIGNATURE" : "CONFLICT", res.status === 401 ? "Kiorly rejected the enrolment code" : "Kiorly rejected the connection request");
    }
    const sent = (await res.json()) as { id: string; intakeKey?: string };
    await save(x, {
      ...doc0,
      status: "REQUESTED",
      request: { id: sent.id, submittedAt: new Date().toISOString() },
      contactEmail: typeof i.contactEmail === "string" ? i.contactEmail : doc0.contactEmail,
      ...(sent.intakeKey ? { intakeKeyEnc: seal(sent.intakeKey) } : {}),
    });
    return viewOf(x);
  });

  return {
    kiorlyConnectGet: get,
    kiorlyConnectAcceptTerms: acceptTerms,
    kiorlyConnectSetPayout: setPayout,
    kiorlyConnectMarkLicence: markLicence,
    kiorlyConnectRequest: request,
  };
}
