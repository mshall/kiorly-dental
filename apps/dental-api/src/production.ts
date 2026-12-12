import { DomainError } from "@kiorly/vertical-framework";
import type { ImagingPort } from "@kiorly/dental-domain";
import type { Notifier } from "./core.ts";
import { withKiorlyEnv } from "./env-alias.ts";

/**
 * Kiorly Dental production mode (KD_MODE=production), parity with Radiology's RM_MODE=production.
 *
 * Nothing pretends: every dependency that is not configured fails in the safe direction, visibly.
 *  - Imaging referrals: there is no direct imaging adapter yet (referrals reach a centre through Kiorly and the Radiology engine). In production the request is
 *    kept PENDING_REFERRAL with IMAGING_NOT_CONFIGURED, retryable; it is never marked REFERRED.
 *  - Messaging: the only sender is the Kiorly MessagingHub (ADR-101, dental.comms_via_hub). The legacy notifier never sends in production: a reminder that would
 *    have used it is FAILED with NOTIFY_NOT_CONFIGURED, never "sent".
 *  - Provider families (malware scan, insurance): a family whose organisation flag is on must have a sandbox or live adapter; the simulated fixture is refused
 *    in production (settings and runtime).
 * The in-process simulators exist only in KD_MODE=simulated and are refused when KX_ENV is pilot or prod.
 */
export type DentalMode = "simulated" | "production";

export interface DentalRuntimeConfig {
  mode: DentalMode; databaseUrl: string; tokenSecret: string; port: number; kxEnv: string;
  metricsToken?: string; corsOrigins: string[]; auditSealMinutes?: number; inboxTick: boolean; credentialSweep: boolean; commsPurge: boolean; kiorexWebhook?: { url: string; clientKey: string; secret: string }; outboxIntervalMs: number;
  comms?: { url: string; productKey: string; secret: string };
  /** WS5 Kiorly Pay: the product API and the callback secrets (current, previous). */
  pay?: { url: string; productKey: string; productSecret: string; callbackSecrets: string[] };
}

/** Pure validation of the process environment. Returns the config, or throws with EVERY problem listed (so an operator fixes them in one round). */
export function loadDentalConfig(raw: NodeJS.ProcessEnv): DentalRuntimeConfig {
  const env = withKiorlyEnv(raw);
  const problems: string[] = [];
  const mode = env.KD_MODE;
  if (mode !== "simulated" && mode !== "production") problems.push("KD_MODE must be simulated (local development, in-process simulators) or production (no simulators; unconfigured dependencies fail closed)");
  const kxEnv = (env.KX_ENV ?? "dev").trim();
  if (mode === "simulated" && ["pilot", "prod"].includes(kxEnv)) problems.push(`KD_MODE=simulated is refused in KX_ENV=${kxEnv}: simulated providers never run on pilot or production`);
  const databaseUrl = env.DATABASE_URL ?? "";
  if (mode === "production") {
    if (!/^postgres(ql)?:\/\//.test(databaseUrl)) problems.push("DATABASE_URL is required (postgres:// or postgresql://)");
    if (!env.KD_TOKEN_SECRET || env.KD_TOKEN_SECRET.length < 32) problems.push("KD_TOKEN_SECRET is required, at least 32 characters");
    if (env.NODE_ENV !== "production") problems.push("NODE_ENV must be production (development sign-in is switched off only then)");
    for (const k of ["KD_IMAGING_MODE", "KD_NOTIFY_MODE"]) if (env[k] && env[k] !== "production") problems.push(`${k}=${env[k]} is refused: production uses no simulated adapter`);
    if (env.KD_METRICS_TOKEN !== undefined && env.KD_METRICS_TOKEN.length < 24) problems.push("KD_METRICS_TOKEN must be at least 24 characters when set");
    // Kiorly Connect: unset = Connect answers SECRETS_NOT_CONFIGURED (fail closed); set but weak or the public development key = refuse to start
    if (env.INTEGRATION_KEK !== undefined && (env.INTEGRATION_KEK.length < 32 || env.INTEGRATION_KEK === "dev-kek-change-me-dev-kek-change-me!")) problems.push("INTEGRATION_KEK must be at least 32 characters and not the development key");
    // Staff sign in only through Kiorly Passport in production: no development sign-in and no local credentials, so Passport must be configured
    const issuer = env.KD_PASSPORT_ISSUER?.trim() ?? "";
    if (!issuer) problems.push("KD_PASSPORT_ISSUER is required in production: staff sign in only through Kiorly Passport (no local sign-in)");
    else if (!/^https:\/\//.test(issuer)) problems.push("KD_PASSPORT_ISSUER must be https in production");
    if (!env.KD_PASSPORT_WEB_CLIENT_ID?.trim()) problems.push("KD_PASSPORT_WEB_CLIENT_ID is required in production (the Passport client registered for the Dental staff web, kiorly-dental-web)");
    if (env.KD_PASSPORT_MOBILE_CLIENT_ID !== undefined && !/^[A-Za-z0-9._-]{1,80}$/.test(env.KD_PASSPORT_MOBILE_CLIENT_ID.trim())) problems.push("KD_PASSPORT_MOBILE_CLIENT_ID must be a client id (default kiorly) or none");
    if (env.KD_PASSPORT_JWKS_URL && !/^https:\/\//.test(env.KD_PASSPORT_JWKS_URL)) problems.push("KD_PASSPORT_JWKS_URL must be https in production");
  }
  const comms = env.KIORLY_COMMS_URL || env.KIORLY_COMMS_PRODUCT_KEY || env.KX_SECRET_COMMS_PRODUCT ? { url: env.KIORLY_COMMS_URL ?? "", productKey: env.KIORLY_COMMS_PRODUCT_KEY ?? "", secret: env.KX_SECRET_COMMS_PRODUCT ?? "" } : undefined;
  if (comms && (!comms.url || !comms.productKey || !comms.secret)) problems.push("the comms hub needs all of KIORLY_COMMS_URL, KIORLY_COMMS_PRODUCT_KEY and KX_SECRET_COMMS_PRODUCT (or none)");
  if (comms?.url && mode === "production" && !/^https:\/\//.test(comms.url)) problems.push("KIORLY_COMMS_URL must be https in production");
  if (mode === "production" && ["pilot", "prod"].includes(kxEnv) && !comms) problems.push("the Kiorly MessagingHub is required in production on pilot and prod (KIORLY_COMMS_URL, KIORLY_COMMS_PRODUCT_KEY, KX_SECRET_COMMS_PRODUCT): patient messages go only through the hub");
  const payVars = ["KIORLY_PAY_URL", "KIORLY_PAY_PRODUCT_KEY", "KX_SECRET_PAY_PRODUCT"].filter((k) => !!env[k]);
  if (payVars.length && payVars.length < 3) problems.push("Kiorly Pay needs all of KIORLY_PAY_URL, KIORLY_PAY_PRODUCT_KEY and KX_SECRET_PAY_PRODUCT (or none)");
  if (mode === "production" && env.KIORLY_PAY_URL && !/^https:\/\//.test(env.KIORLY_PAY_URL)) problems.push("KIORLY_PAY_URL must be https in production");
  if (payVars.length === 3 && (!env.KX_SECRET_PAY_CALLBACK || env.KX_SECRET_PAY_CALLBACK.length < 32)) problems.push("Kiorly Pay needs KX_SECRET_PAY_CALLBACK (32 characters or more) to verify the gateway's callbacks");
  const port = Number(env.PORT ?? 4700);
  if (!Number.isInteger(port) || port < 1 || port > 65535) problems.push("PORT must be 1 to 65535");
  const seal = env.KD_AUDIT_SEAL_MINUTES ? Number(env.KD_AUDIT_SEAL_MINUTES) : undefined;
  if (seal !== undefined && !(seal > 0)) problems.push("KD_AUDIT_SEAL_MINUTES must be a positive number when set");
  if (problems.length) throw new Error(`Kiorly Dental refuses to start:\n - ${problems.join("\n - ")}`);
  return {
    mode: mode as DentalMode, databaseUrl, tokenSecret: env.KD_TOKEN_SECRET ?? "", port, kxEnv,
    ...(env.KD_METRICS_TOKEN ? { metricsToken: env.KD_METRICS_TOKEN } : {}), corsOrigins: (env.KD_CORS_ORIGINS ?? "").split(",").map((x) => x.trim()).filter(Boolean),
    ...(seal ? { auditSealMinutes: seal } : {}), inboxTick: env.KD_INBOX_TICK === "on", credentialSweep: env.KD_CREDENTIAL_SWEEP === "on",
    ...(env.KD_KIORLY_WEBHOOK_URL?.trim() && env.KD_KIORLY_CLIENT_KEY?.trim() && env.KX_SECRET_DENTAL_WEBHOOK?.trim() ? { kiorexWebhook: { url: env.KD_KIORLY_WEBHOOK_URL.trim(), clientKey: env.KD_KIORLY_CLIENT_KEY.trim(), secret: env.KX_SECRET_DENTAL_WEBHOOK } } : {}),
    outboxIntervalMs: Math.max(1_000, Number(env.KD_OUTBOX_INTERVAL_MS ?? 15_000) || 15_000), commsPurge: env.KD_COMMS_PURGE !== "off", ...(comms ? { comms } : {}),
    ...(payVars.length === 3 ? { pay: { url: env.KIORLY_PAY_URL!, productKey: env.KIORLY_PAY_PRODUCT_KEY!, productSecret: env.KX_SECRET_PAY_PRODUCT!, callbackSecrets: [env.KX_SECRET_PAY_CALLBACK, env.KX_SECRET_PAY_CALLBACK_PREVIOUS].filter((x): x is string => !!x) } } : {}),
  };
}

/** Production imaging port: no imaging adapter is configured, so a referral is never claimed as sent. */
export const unconfiguredImaging: ImagingPort = {
  async requestReferral() { throw new DomainError("IMAGING_NOT_CONFIGURED", "no imaging referral route is configured for this practice"); },
};
/** Production legacy notifier: messages go only through the Kiorly MessagingHub; this one refuses, so a reminder is FAILED, never counted as sent. */
export const unconfiguredNotifier: Notifier = {
  mode: "real",
  async send() { throw new DomainError("NOTIFY_NOT_CONFIGURED", "no message channel is configured outside the Kiorly hub"); },
};
/** The simulators, for KD_MODE=simulated only. */
export const simulatedImaging: ImagingPort = { async requestReferral(i) { return { referralRef: `sim-${i.referralId}` }; } };
export const simulatedNotifier: Notifier = { mode: "simulated", async send(i) { return { providerRef: `sim-${i.idempotencyKey}` }; } };
