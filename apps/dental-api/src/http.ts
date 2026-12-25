import { createServer } from "node:http";
import { readFile } from "node:fs/promises";
import { extname, join, normalize, resolve } from "node:path";
import { fileURLToPath } from "node:url";
import { Metrics } from "./metrics.ts";
import type { IncomingMessage, Server, ServerResponse } from "node:http";
import { DomainError } from "@kiorly/vertical-framework";
import type { App } from "./app.ts";
import type { Db } from "./db.ts";
import type { Principal, TokenService } from "./auth.ts";
import { GateError } from "./core.ts";
import { csvWriter, ledgerExport, requestStats, xlsxWriter } from "@kiorly/engines";
import { WORKSPACE_HEADER, workspaceGateOn, workspaceStale } from "./workspace-gate.ts";
import { activeFlagCache } from "./flag-snapshot-cache.ts";
import { handlePartnerMarketplaceRead } from "./partner-marketplace-reads.ts";
import { SITE_SERVICE_PATH } from "./provider-site.ts";
import { pickLocale, publicBaseFor, renderNotFound, renderPortal } from "./passport-portal.core.ts";

const STATUS: Record<string, number> = { CREDENTIAL_LAPSED: 403, FOUR_EYES_REQUIRED: 403, NOT_QUALIFIED: 403, APPROVAL_REQUIRED: 409, APPROVAL_MISMATCH: 409, APPROVAL_USED: 409, WRITE_OFF_TOO_LARGE: 409, GATE_RECORDER_REQUIRED: 403, GATE_EVIDENCE_REQUIRED: 400, IDENTITY_NOT_CONFIGURED: 503, SAFETY_BLOCK: 409, CLINICAL_APPROVER_REQUIRED: 403, PAYOUT_GROSS_MISMATCH: 409, PAYMENT_NOT_CAPTURED: 409, ALREADY_PAID_OUT: 409, AMOUNT_MISMATCH: 409, ALREADY_MATCHED: 409, MAKER_CANNOT_CHECK: 403, CHECKER_LACKS_ROLE: 403, NOT_PENDING: 409, ALREADY_APPROVED: 409, ALREADY_ON_ORDER: 409, NOTHING_TO_ORDER: 409, NOT_APPROVED: 409, REVIEW_NOT_FOUND: 404, KIORLY_UNAVAILABLE: 502, KIORLY_NOT_CONFIGURED: 409, NOT_CONFIGURED: 503, LINK_INVALID: 404, PDF_FONT_REQUIRED: 409, OBJECT_INTEGRITY: 409, CREDENTIAL_NOT_VERIFIABLE: 409, PAY_NOT_CONFIGURED: 503, METHOD_NOT_ALLOWED: 400, PAY_UNAVAILABLE: 503, ONLINE_PAY_NOT_CONFIGURED: 409, NOTHING_DUE: 409, USE_KIORLY_PAY: 409, PAY_MERCHANT_SCOPE: 403, PAY_NO_ELIGIBLE_PROVIDER: 422, PAY_REFUND_EXCEEDS_CAPTURE: 409, NOT_READY: 503, AUDIT_CHAIN_BROKEN: 409, STATION_BUSY: 409, PROVIDER_ERROR: 502, PROVIDER_NOT_CONFIGURED: 503, SECRETS_NOT_CONFIGURED: 503, UPLOAD_QUARANTINED: 422, UPLOAD_NOT_VERIFIED_CLEAN: 422, CONFLICT_RETRY: 409,
  BAD_REQUEST: 400, INVALID_INPUT: 400, NO_ACTIVE_PRICE: 409, PAN_NOT_ACCEPTED: 400, REASON_REQUIRED: 400, DEV_ROLE_UNKNOWN: 400, NOT_STAFF: 403, ORG_CHOICE_REQUIRED: 409, PASSPORT_NOT_CONFIGURED: 503, PASSPORT_UNAVAILABLE: 503, CHECKOUT_HOST_NOT_ALLOWED: 502, IDEMPOTENCY_KEY_REQUIRED: 400, WORKSPACE_STALE: 409, UNAUTHENTICATED: 401, FORBIDDEN: 403, FEATURE_DISABLED: 403, CREDENTIAL_REQUIRED: 403, NOT_FOUND: 404,
  PORTAL_SLUG_INVALID: 400, PORTAL_COLOR_INVALID: 400, PORTAL_LOGO_INVALID: 400, PORTAL_ORIGIN_INVALID: 400, PORTAL_SERVICES_INVALID: 400, PORTAL_SLUG_TAKEN: 409, PORTAL_NOT_READY: 409,
  VERSION_CONFLICT: 409, SLOT_UNAVAILABLE: 409, DUPLICATE: 409, INVALID_TRANSITION: 409, TERMINAL_STATE: 409, SIGNED_IMMUTABLE: 409, BASE_NOT_SIGNED: 409, CANNOT_START: 409,
  DISINFECTION_REQUIRED: 409, PACK_NOT_RELEASED: 409, PACK_EXPIRED: 409, PACK_ALREADY_USED: 409, PACK_RECALLED: 409, CYCLE_MISMATCH: 409, NO_POLICY_CONFIGURED: 409, BI_ALREADY_RECORDED: 409,
  MARKETPLACE_CLOSED: 409, CONSENT_REQUIRED: 409, TEMPLATE_NOT_APPROVED: 409, CYCLE_NOT_UNLOADED: 409, ALREADY_UNLOADED: 409, LOAD_RUNNING: 409, LOAD_CLOSED: 409, LEGAL_REVIEW_REQUIRED: 409, ALLERGY_CHECK_REQUIRED: 409, CONTROLLED_NOT_PERMITTED: 422, INVALID_SIGNATURE: 401, COMMS_NOT_CONFIGURED: 503, OVERPAYMENT: 409, REFUND_TOO_LARGE: 409, HAS_RECEIPTS: 409, PRICE_MISSING: 409, COVERAGE_REQUIRED: 409, COVERAGE_EXPIRED: 409, NOT_LINKED: 403, LINK_CODE_INVALID: 400, ATTACHMENT_TOO_LARGE: 413, INTEGRATION_NOT_CONFIGURED: 501, GUARDIAN_REQUIRED: 409, CHAIR_UNAVAILABLE: 409, IDEMPOTENCY_KEY_REUSED: 409, NOT_A_BI_FAILURE: 409, ITEM_DONE: 409, QUOTE_PRICE_MISSING: 409, QUOTE_PLAN_CLOSED: 409, QUOTE_EXPIRED: 409, QUOTE_STALE: 409, LOT_EXPIRED: 409, LOT_RECALLED: 409, LOT_EXHAUSTED: 409, REGISTRATION_INCOMPLETE: 422,
};
/**
 * DomainError may be thrown from @kiorly/dental-domain's copy of KVF while http.ts
 * imports another (nested node_modules). Duck-type so clinical/money codes are not
 * silently remapped to INTERNAL.
 */
const asDomainError = (e: unknown): DomainError | null => {
  if (e instanceof DomainError) return e;
  if (e && typeof e === "object" && (e as { name?: string }).name === "DomainError" && typeof (e as { code?: unknown }).code === "string") {
    return e as DomainError;
  }
  return null;
};
const asGateError = (e: unknown): GateError | null => {
  if (e instanceof GateError) return e;
  if (e && typeof e === "object" && (e as { name?: string }).name === "GateError" && typeof (e as { code?: unknown }).code === "string") {
    return e as GateError;
  }
  return null;
};
const status = (e: unknown) => {
  const d = asDomainError(e);
  return d ? STATUS[d.code] ?? 422 : 500;
};

interface Req { headers: IncomingMessage["headers"]; p: Principal; body: Rec; params: string[]; query: URLSearchParams; key: string }
/** A handler may answer with raw bytes (file download, CSV) instead of JSON. */
export interface RawReply { __raw: true; status?: number; headers: Record<string, string>; body: Buffer | string }
type Rec = Record<string, any>;
interface Route { method: string; path: string; re: RegExp; auth: boolean; needsKey: boolean; big: boolean; h: (r: Req) => Promise<unknown> }

/** The Passport subject of a staff session lives on its staff link; a session without one (dev sign-in) is not gated. */
async function staffWorkspaceStale(app: App, p: Principal, contextId: string | string[] | undefined): Promise<boolean> {
  const sub = await app.passportSubOf(p.orgId, p.userId);
  return !!sub && workspaceStale({ sub, localOrgId: p.orgId, contextId });
}

export interface ServerOptions { /** KD_PUBLIC_URL: the origin printed in the public page QR (else the request host) */ publicBaseUrl?: string; /** rollout of the French and Spanish interface (platform.i18n_fr, platform.i18n_es); both OFF unless the environment turns them on */ i18n?: { fr?: boolean; es?: boolean }; db?: Db; devLogin?: boolean; staff?: import("./staff-signin.ts").StaffSignIn; webRoot?: string; corsOrigins?: string[]; metricsToken?: string; log?: (line: string) => void; metrics?: Metrics; ready?: () => Promise<boolean>; scrapeGauges?: () => Promise<Record<string, number>> }
/** The linked patient a service-plane call speaks for (nothing else from the body reaches the read operations). */
const svcWho = (b: Rec | undefined) => ({ patientRef: b?.patientRef, kiorlyUserRef: b?.kiorlyUserRef });
export function buildServer(app: App, tokens: TokenService, opts: ServerOptions = {}): Server & { routeTable: { method: string; path: string; auth: boolean }[] } {
  const metrics = opts.metrics ?? new Metrics();
  const routes: Route[] = [];
  const add = (method: string, path: string, h: Route["h"], o: { auth?: boolean; read?: boolean; big?: boolean } = {}) =>
    routes.push({ method, path, re: new RegExp(`^${path.replace(/:[a-zA-Z]+/g, "([^/]+)")}$`), auth: o.auth ?? true, needsKey: method !== "GET" && !o.read, big: !!o.big, h });
  const w = (path: string, h: Route["h"], method = "POST") => add(method, path, h);
  const r = (path: string, h: Route["h"], method = "GET") => add(method, path, h, { read: true });

  r("/v1/mobile/bootstrap", ({ p }) => app.mobileBootstrap(p));
  r("/v1/mobile/work-orders", ({ p }) => app.mobileWorkOrders(p));
  // Staff sign-in through Kiorly Passport (staff-signin.ts): the sign-in page reads what is available; the code exchange answers a product session; admins manage staff links
  add("GET", "/v1/auth/config", async () => ({ ...(opts.staff ? await opts.staff.config(!!opts.devLogin) : { passport: { enabled: false, reason: "NOT_CONFIGURED" }, devLogin: !!opts.devLogin }), i18n: { fr: opts.i18n?.fr === true, es: opts.i18n?.es === true } }), { auth: false, read: true });
  if (opts.staff) {
    const st = opts.staff;
    add("POST", "/v1/auth/passport", ({ body }) => st.signIn(body ?? {}), { auth: false, read: true });
    r("/v1/staff", ({ p }) => st.list(p));
    w("/v1/staff", ({ p, body }) => st.invite(p, body ?? {}));
    w("/v1/staff/:id/revoke", ({ p, params }) => st.revoke(p, params[0]!));
  }
  if (opts.devLogin) { // development and simulated mode only (main.ts); production signs in through Kiorly Passport OIDC
    add("GET", "/v1/auth/dev-orgs", async () => ({ orgs: await app.mobileDevOrgs() }), { auth: false, read: true });
    add("POST", "/v1/auth/dev-login", ({ body }) => app.mobileDevLogin(String(body?.orgSlug ?? ""), String(body?.role ?? "")), { auth: false, read: true });
  }
  // admin plane
  w("/v1/admin/organizations", ({ p, body }) => app.provisionOrganization(p, body));
  w("/v1/admin/organizations/:id/flags", ({ p, params, body, key }) => app.setFlags(p, { ...body, orgId: params[0] }, key), "PUT");
  w("/v1/admin/organizations/:id/entitlements", ({ p, params, body, key }) => app.setEntitlements(p, { ...body, orgId: params[0] }, key), "PUT");
  w("/v1/marketplace/switch", ({ p, body, key }) => app.setMarketplaceSwitch(p, body, key), "PUT");
  w("/v1/config/dental/:layer", ({ p, params, body, key }) => app.setConfig(p, { ...body, layer: params[0] }, key), "PUT");
  w("/v1/config/dental/:layer/rollback", ({ p, params, body, key }) => app.rollbackConfig(p, { ...body, layer: params[0] }, key));
  r("/v1/config/dental/:layer/history", ({ p, params }) => app.configHistory(p, { layer: params[0] }));
  r("/v1/config/effective", ({ p }) => app.effectiveConfig(p, {}));
  w("/v1/config/price-list", ({ p, body, key }) => app.setPriceList(p, body, key), "PUT");
  r("/v1/config/price-list", ({ p }) => app.getPriceList(p, {}));
  r("/v1/mode", ({ p }) => app.mode(p, {}));
  r("/v1/ops/flag-cache", async ({ p }) => { if (p.role !== "KIORLY_ADMIN") throw new DomainError("FORBIDDEN", "platform operations only"); return activeFlagCache()?.meta() ?? { state: "UNMANAGED" }; });
  r("/v1/ops/slo", async ({ p }) => { if (p.role !== "KIORLY_ADMIN") throw new DomainError("FORBIDDEN", "platform operations only: the figures cover every tenant served by this process"); return { ...requestStats.availabilityReport(metrics.stats, { name: "api-availability", target: 0.999 }), latency: metrics.stats.summary(() => true, 60) }; });
  w("/v1/queue/tickets", ({ p, body, key }) => app.queueJoin(p, body, key));
  w("/v1/queue/call-next", ({ p, body, key }) => app.queueCallNext(p, body, key));
  r("/v1/queue/board", ({ p }) => app.queueBoard(p, {}));
  r("/v1/queue/tickets/:id", ({ p, params }) => app.queueTicket(p, { ticketId: params[0]! }));
  w("/v1/queue/tickets/:id/:event", ({ p, params, body, key }) => app.queueEvent(p, { ...body, ticketId: params[0], event: params[1] }, key));
  r("/v1/providers", ({ p }) => app.providerSettingsList(p, {}));
  w("/v1/providers/:family", ({ p, params, body, key }) => app.providerSettings(p, { ...body, family: params[0] }, key), "PUT");
  w("/v1/patients/:ref/coverage/:payer/eligibility", ({ p, params, key }) => app.providerEligibility(p, { patientRef: params[0], payerId: params[1] }, key));
  w("/v1/claims/:id/provider-submit", ({ p, params, key }) => app.providerClaimSubmit(p, { claimId: params[0] }, key));
  r("/v1/audit", ({ p }) => app.auditTrail(p, {}));
  add("POST", "/api/v1/webhooks/kiorly/communications", async () => ({}), { auth: false, read: true }); // handled before the body parser (raw bytes)
  add("POST", "/v1/pay/callbacks", async () => ({}), { auth: false, read: true }); // WS5 Kiorly Pay product callback: signed over the raw bytes, handled before the body parser
  // WS5 Kiorly Pay (flag dental.kiorly_pay): online payment of an issued invoice (full, partial or an instalment), list, refund; merchants set by a Kiorly administrator
  w("/v1/invoices/:id/online-payments", ({ p, params, body, key }) => app.kpStart(p, { ...body, invoiceId: params[0] }, key));
  r("/v1/invoices/:id/online-payments", ({ p, params }) => app.kpList(p, { invoiceId: params[0] }));
  w("/v1/invoices/:id/online-payments/:intentId/refunds", ({ p, params, body, key }) => app.kpRefund(p, { ...body, invoiceId: params[0], intentId: params[1] }, key));
  // WS5 patient side (Kiorly patient app, patient token scoped by patientRef, flag dental.kiorly_pay): own open invoices and instalments, start a payment
  // (the Kiorly Pay CheckoutAction), payment and refund status. Payment and refund status stay readable with the flag off (payments already made stay serviceable).
  r("/v1/me/invoices", ({ p }) => app.kpPatientInvoices(p, {}));
  w("/v1/me/invoices/:id/payments", ({ p, params, body, key }) => app.kpPatientStart(p, { ...body, invoiceId: params[0] }, key));
  r("/v1/me/payments", ({ p }) => app.kpPatientPayments(p, {}));
  r("/v1/me/payments/:intentId", ({ p, params }) => app.kpPatientPayment(p, { intentId: params[0] }));
  r("/v1/me/refunds", ({ p }) => app.kpPatientRefunds(p, {}));
  // the same operations for the Kiorly platform's dental-care proxy (service credential with dental.patient_service, linked patient named in the body, dental.patient_app on)
  add("POST", "/v1/service/pay/invoices", ({ p, body }) => app.kpPatientInvoices(p, svcWho(body)), { read: true });
  w("/v1/service/pay/invoices/:id/payments", ({ p, params, body, key }) => app.kpPatientStart(p, { ...body, invoiceId: params[0] }, key));
  add("POST", "/v1/service/pay/payments", ({ p, body }) => app.kpPatientPayments(p, svcWho(body)), { read: true });
  add("POST", "/v1/service/pay/payments/:intentId", ({ p, params, body }) => app.kpPatientPayment(p, { ...svcWho(body), intentId: params[0] }), { read: true });
  add("POST", "/v1/service/pay/refunds", ({ p, body }) => app.kpPatientRefunds(p, svcWho(body)), { read: true });
  w("/v1/platform/orgs/:id/kiorly-pay", ({ p, params, body, key }) => app.kpSetMerchants(p, { ...body, orgId: params[0] }, key), "PUT");
  // FINAL-GAP-12 E33 Business SaaS subscription (commerce-kernel): practice plan, auto-renew, payment-method token, activation; Kiorly sets plan prices
  // V6-B06: the practice's side of its own website (profile, each practitioner's own listing consent, website reservations and urgent requests)
  r("/v1/provider-site/profile", ({ p }) => app.siteProfileGet(p, {}));
  w("/v1/provider-site/profile", ({ p, body, key }) => app.siteProfileSave(p, body, key), "PUT");
  w("/v1/provider-site/my-listing", ({ p, body, key }) => app.siteMyListing(p, body, key), "PUT");
  w("/v1/provider-site/listings/:staffRef/withdraw", ({ p, params, key }) => app.siteListingWithdraw(p, { staffRef: params[0] }, key));
  r("/v1/provider-site/reservations", ({ p }) => app.siteReservations(p, {}));
  w("/v1/provider-site/reservations/:id/close", ({ p, params, key }) => app.siteReservationClose(p, { reservationId: params[0] }, key));
  r("/v1/subscription", ({ p }) => app.subscriptionView(p));
  r("/v1/subscription/impact", ({ p, query }) => app.subscriptionImpact(p, query.get("to") ?? undefined));
  w("/v1/subscription/auto-renew", ({ p, body }) => app.subscriptionAutoRenew(p, body ?? {}));
  w("/v1/subscription/payment-method", ({ p, body }) => app.subscriptionPaymentMethod(p, body ?? {}));
  w("/v1/subscription/activate", ({ p, body }) => app.subscriptionActivate(p, body ?? {}));
  w("/v1/admin/plan-prices", ({ p, body }) => app.setPlanPrice(p, body ?? {}));
  w("/v1/admin/organizations/:id/subscription/force-auto-renew", ({ p, params, body }) => app.subscriptionForceAutoRenew(p, params[0]!, body ?? {}));
  r("/v1/inbound/events", ({ p, body }) => app.deliverInbound(p, body ?? {}), "POST"); // idempotent on the event id, so no Idempotency-Key
  r("/v1/inbound/events", ({ p, query }) => app.listInbound(p, query.get("state") ?? undefined));
  w("/v1/inbound/events/replay", ({ p, body }) => app.replayInbound(p, body ?? {}));
  r("/v1/outbound/events", ({ p, query }) => app.listOutbound(p, query.get("status") ?? undefined));
  w("/v1/outbound/events/replay", ({ p, body }) => app.replayOutbound(p, body ?? {}));
  r("/v1/audit/chain", ({ p }) => app.auditChainVerify(p, {}));
  w("/v1/audit/chain/seal", ({ p, key }) => app.auditChainSeal(p, {}, key));
  // patients and charts
  w("/v1/patients", ({ p, body, key }) => app.registerPatient(p, body, key));
  r("/v1/patients/:ref", ({ p, params }) => app.getPatient(p, { patientRef: params[0]! }));
  r("/v1/patients/:ref/exams", ({ p, params }) => app.listExams(p, { patientRef: params[0]! }));
  r("/v1/patients/:ref/plans", ({ p, params }) => app.plans.list(p, { patientRef: params[0]! }));
  r("/v1/patients/:ref/imaging-availability", ({ p, params, query }) => app.imgAvailability(p, { patientRef: params[0]!, ...(query.get("tooth") ? { tooth: Number(query.get("tooth")) } : {}) }));
  w("/v1/exams", ({ p, body, key }) => app.startExam(p, body, key));
  w("/v1/exams/:id/teeth/:fdi", ({ p, params, body, key }) => app.chart(p, { ...body, examId: params[0], tooth: params[1] }, key), "PUT");
  w("/v1/exams/:id/sign", ({ p, params, body, key }) => app.sign(p, { ...body, examId: params[0] }, key));
  w("/v1/exams/:id/amend", ({ p, params, body, key }) => app.amend(p, { ...body, examId: params[0] }, key));
  r("/v1/exams/:id", ({ p, params }) => app.getExam(p, { examId: params[0]! }));
  r("/v1/exams/:id/compare/:other", ({ p, params }) => app.compareExams(p, { examId: params[0], otherId: params[1] }));
  w("/v1/perio", ({ p, body, key }) => app.startPerio(p, body, key));
  w("/v1/perio/:id/teeth/:fdi", ({ p, params, body, key }) => app.recordPerio(p, { ...body, perioId: params[0], tooth: params[1] }, key), "PUT");
  w("/v1/perio/:id/sign", ({ p, params, body, key }) => app.signPerio(p, { ...body, perioId: params[0] }, key));
  r("/v1/perio/:id", ({ p, params }) => app.getPerio(p, { perioId: params[0]! }));
  r("/v1/perio/:id/summary", ({ p, params }) => app.perioSummary(p, { perioId: params[0]! }));
  r("/v1/perio/:id/compare/:other", ({ p, params }) => app.perioCompare(p, { perioId: params[0], otherId: params[1] }));
  // treatment plans
  w("/v1/plans", ({ p, body, key }) => app.plans.draft(p, body, key));
  for (const [path, fn] of [["present", app.plans.present], ["accept", app.plans.accept], ["decline", app.plans.decline], ["cancel", app.plans.cancel]] as const)
    w(`/v1/plans/:id/${path}`, ({ p, params, body, key }) => fn(p, { ...body, planId: params[0] }, key));
  w("/v1/plans/:id/items/:item/consent", ({ p, params, body, key }) => app.plans.itemConsent(p, { ...body, planId: params[0], itemId: params[1] }, key));
  w("/v1/plans/:id/items/:item/session", ({ p, params, body, key }) => app.plans.session(p, { ...body, planId: params[0], itemId: params[1] }, key));
  w("/v1/plans/:id/items/:item/status", ({ p, params, body, key }) => app.plans.itemState(p, { ...body, planId: params[0], itemId: params[1] }, key));
  w("/v1/plans/:id/items/:item/payment", ({ p, params, body, key }) => app.plans.payment(p, { ...body, planId: params[0], itemId: params[1] }, key));
  w("/v1/plans/:id/items/:item/insurance", ({ p, params, body, key }) => app.plans.insurance(p, { ...body, planId: params[0], itemId: params[1] }, key));
  r("/v1/plans/:id", ({ p, params }) => app.plans.get(p, { planId: params[0]! }));
  r("/v1/plans/:id/status", ({ p, params }) => app.plans.status(p, { planId: params[0]! }));
  r("/v1/plans/:id/estimate", ({ p, params, body }) => app.plans.estimate(p, { ...body, planId: params[0] }), "POST");
  // financial quotations (money offer only: separate from clinical acceptance and consent)
  w("/v1/plans/:id/quotations", ({ p, params, body, key }) => app.quotationIssue(p, { ...body, planId: params[0] }, key));
  r("/v1/plans/:id/quotations", ({ p, params }) => app.quotationList(p, { planId: params[0]! }));
  w("/v1/plans/:id/presentation", ({ p, params, body }) => app.planPresentation(p, { ...body, planId: params[0] }));
  w("/v1/plans/:id/passport-proposals", ({ p, params, body, key }) => app.proposalIssue(p, { ...body, planId: params[0] }, key));
  r("/v1/plans/:id/passport-proposal", ({ p, params }) => app.proposalStaffView(p, { planId: params[0]! }));
  w("/v1/passport-proposals/:id/withdraw", ({ p, params, body, key }) => app.proposalWithdraw(p, { ...body, proposalId: params[0] }, key));
  w("/v1/quotations/:id/decision", ({ p, params, body, key }) => app.quotationDecide(p, { ...body, quotationId: params[0] }, key));
  // material traceability and the lab price of a case
  w("/v1/material-lots", ({ p, body, key }) => app.materialReceive(p, body, key));
  r("/v1/material-lots", ({ p }) => app.materialList(p, {}));
  w("/v1/material-lots/:id/recall", ({ p, params, body, key }) => app.materialRecall(p, { ...body, lotId: params[0] }, key));
  r("/v1/material-lots/:id/trace", ({ p, params }) => app.materialTrace(p, { lotId: params[0]! }));
  w("/v1/material-usages", ({ p, body, key }) => app.materialUse(p, body, key));
  r("/v1/patients/:ref/materials", ({ p, params }) => app.materialForPatient(p, { patientRef: params[0]! }));
  w("/v1/case-costs", ({ p, body, key }) => app.caseCost(p, body, key));
  // Financial Intelligence, Executive Command Center and the business action center
  r("/v1/command-center", ({ p, query }) => app.commandCenter(p, { ...(query.get("from") ? { from: query.get("from")! } : {}), ...(query.get("to") ? { to: query.get("to")! } : {}) }));
  r("/v1/command-center/metrics/:id", ({ p, params, query }) => app.commandCenterRows(p, { metricId: params[0]!, ...(query.get("from") ? { from: query.get("from")! } : {}), ...(query.get("to") ? { to: query.get("to")! } : {}) }));
  w("/v1/actions/scan", ({ p, body, key }) => app.actionScan(p, body, key));
  r("/v1/actions", ({ p, query }) => app.actionList(p, { ...(query.get("status") ? { status: query.get("status")! } : {}) }));
  w("/v1/actions/move", ({ p, body, key }) => app.actionMove(p, body, key));
  r("/v1/actions/history", ({ p, query }) => app.actionHistory(p, { actionId: query.get("actionId") ?? "" }));
  // shared Financial Intelligence + Business Action Center (flag dental.financial_intelligence; OFF answers 404)
  const period = (query: URLSearchParams) => ({ ...(query.get("from") ? { from: query.get("from")! } : {}), ...(query.get("to") ? { to: query.get("to")! } : {}) });
  r("/v1/fi/briefing", ({ p, query }) => app.fiBriefing(p, { cadence: query.get("cadence") ?? "daily", locale: query.get("locale") ?? "en" }));
  r("/v1/fi/command-center", ({ p, query }) => app.fiCommandCenter(p, { ...period(query), locale: query.get("locale") ?? "en" }));
  r("/v1/fi/procedure-economics", ({ p, query }) => app.fiProcedureEconomics(p, { by: query.get("by") ?? "code" }));
  r("/v1/fi/procedure-economics/config", ({ p }) => app.fiProcedureEconomicsConfigGet(p, {}));
  w("/v1/fi/procedure-economics/config", ({ p, body, key }) => app.fiProcedureEconomicsConfigSet(p, body, key), "PUT");
  r("/v1/chairs/:id/utilisation", ({ p, params, query }) => app.chairUtilisation(p, { chairId: params[0]!, start: query.get("start") ?? "", end: query.get("end") ?? "" }));
  r("/v1/fi/command-center/rows", ({ p, query }) => app.fiCommandCenterRows(p, { ...period(query), locale: query.get("locale") ?? "en", list: query.get("list"), id: query.get("id"), offset: query.get("offset"), limit: query.get("limit") }));
  w("/v1/fi/detect", ({ p, body, key }) => app.fiDetect(p, body, key));
  r("/v1/fi/actions", ({ p }) => app.fiActions(p, {}));
  r("/v1/fi/actions/:id/events", ({ p, params }) => app.fiActionEvents(p, { actionId: params[0]! }));
  w("/v1/fi/actions/:id/commands", ({ p, params, body, key }) => app.fiActionCommand(p, { ...body, actionId: params[0] }, key));
  // dental laboratory work orders
  w("/v1/work-orders", ({ p, body, key }) => app.woDraft(p, body, key));
  r("/v1/work-orders", ({ p }) => app.woList(p, {}));
  w("/v1/work-orders/:id/disinfect", ({ p, params, body, key }) => app.woDisinfect(p, { ...body, workOrderId: params[0] }, key));
  w("/v1/work-orders/:id/events/:event", ({ p, params, body, key }) => app.woEvent(p, { ...body, workOrderId: params[0], event: params[1] }, key));
  r("/v1/work-orders/:id", ({ p, params }) => app.woGet(p, { workOrderId: params[0]! }));
  r("/v1/work-orders/:id/overview", ({ p, params }) => app.woOverview(p, { workOrderId: params[0]! }));
  // sterilization
  w("/v1/sterilizer-cycles", ({ p, body, key }) => app.cycleRecord(p, body, key));
  w("/v1/sterilizer-cycles/:id/bi-result", ({ p, params, body, key }) => app.biResult(p, { ...body, cycleId: params[0] }, key));
  r("/v1/sterilizer-cycles/:id", ({ p, params }) => app.cycleGet(p, { cycleId: params[0]! }));
  r("/v1/sterilizer-cycles/:id/recall", ({ p, params }) => app.recallGet(p, { cycleId: params[0]! }));
  w("/v1/packs", ({ p, body, key }) => app.packCreate(p, body, key));
  w("/v1/packs/:id/use", ({ p, params, body, key }) => app.packUse(p, { ...body, packId: params[0] }, key));
  r("/v1/packs/:id", ({ p, params }) => app.packGet(p, { packId: params[0]! }));
  // chairs and equipment
  w("/v1/chairs", ({ p, body, key }) => app.chairCreate(p, body, key));
  w("/v1/chair-bookings", ({ p, body, key }) => app.chairBook(p, body, key));
  w("/v1/chair-bookings/:ref/cancel", ({ p, params, key }) => app.chairBookingCancel(p, { appointmentRef: params[0] }, key));
  r("/v1/chairs/:id/bookings", ({ p, params }) => app.chairBookings(p, { chairId: params[0]! }));
  w("/v1/equipment", ({ p, body, key }) => app.eqCreate(p, body, key));
  w("/v1/equipment/:id/status", ({ p, params, body, key }) => app.eqStatus(p, { ...body, equipmentId: params[0] }, key));
  r("/v1/equipment", ({ p }) => app.eqList(p, {}));
  // imaging and marketplace
  w("/v1/imaging-requests", ({ p, body, key }) => app.imgRequest(p, body, key));
  w("/v1/imaging-requests/:id/retry", ({ p, params, key }) => app.imgRetry(p, { requestId: params[0] }, key));
  r("/v1/imaging-requests/:id", ({ p, params }) => app.imgGet(p, { requestId: params[0]! }));
  w("/v1/imaging-studies", ({ p, body, key }) => app.studyLink(p, body, key));
  w("/v1/marketplace/listing-plan", ({ p, body, key }) => app.listingPlan(p, body, key));
  // front desk: patients, appointments, recalls, reminders
  r("/v1/patients", ({ p, query }) => app.searchPatients(p, { q: query.get("q") ?? "", limit: Number(query.get("limit") ?? 30) }));
  w("/v1/patients/:ref/profile", ({ p, params, body, key }) => app.updateProfile(p, { ...body, patientRef: params[0] }, key), "PUT");
  r("/v1/patients/:ref/summary", ({ p, params }) => app.summary(p, { patientRef: params[0]! }));
  w("/v1/patients/:ref/link-code", ({ p, params, key }) => app.linkCode(p, { patientRef: params[0] }, key));
  r("/v1/chairs", ({ p }) => app.chairList(p, {}));
  w("/v1/chairs/:id/status", ({ p, params, body, key }) => app.chairStatus(p, { ...body, chairId: params[0] }, key));
  r("/v1/chairs/:id/free-slots", ({ p, params, query }) => app.freeSlotsOp(p, { chairId: params[0]!, date: query.get("date") ?? "", minutes: Number(query.get("minutes") ?? 30) }));
  w("/v1/appointments", ({ p, body, key }) => app.apptBook(p, body, key));
  r("/v1/appointments", ({ p, query }) => app.apptList(p, { ...(query.get("from") ? { from: query.get("from")! } : {}), ...(query.get("to") ? { to: query.get("to")! } : {}), ...(query.get("chairId") ? { chairId: query.get("chairId")! } : {}), ...(query.get("dentistId") ? { dentistId: query.get("dentistId")! } : {}), ...(query.get("patientRef") ? { patientRef: query.get("patientRef")! } : {}) }));
  r("/v1/appointments/:id", ({ p, params }) => app.apptGet(p, { appointmentId: params[0]! }));
  w("/v1/appointments/:id/events/:event", ({ p, params, body, key }) => app.apptEvent(p, { ...body, appointmentId: params[0], event: params[1] }, key));
  w("/v1/appointments/:id/reschedule", ({ p, params, body, key }) => app.apptReschedule(p, { ...body, appointmentId: params[0] }, key));
  w("/v1/recalls", ({ p, body, key }) => app.recallOpen(p, body, key));
  r("/v1/recalls", ({ p, query }) => app.recallList(p, { ...(query.get("status") ? { status: query.get("status")! } : {}), ...(query.get("patientRef") ? { patientRef: query.get("patientRef")! } : {}), ...(query.get("dueBefore") ? { dueBefore: query.get("dueBefore")! } : {}) }));
  w("/v1/recalls/:id/events/:event", ({ p, params, body, key }) => app.recallDo(p, { ...body, recallId: params[0], event: params[1] }, key));
  w("/v1/recalls/:id/remind", ({ p, params, body, key }) => app.recallRemind(p, { ...body, recallId: params[0] }, key));
  r("/v1/reminders", ({ p }) => app.reminderList(p, {}));
  r("/v1/me/layout", ({ p }) => app.getLayout(p, {}));
  w("/v1/me/layout", ({ p, body, key }) => app.setLayout(p, body, key), "PUT");
  r("/v1/sterilizer-loads", ({ p }) => app.loadList(p, {}));
  r("/v1/sterilization-evidence", ({ p }) => app.evidence(p, {}));
  w("/v1/sterilizer-loads", ({ p, body, key }) => app.loadStart(p, body, key));
  w("/v1/sterilizer-loads/:id/abort", ({ p, params, body, key }) => app.loadAbort(p, { ...body, loadId: params[0] }, key));
  w("/v1/sterilizer-cycles/:id/unload", ({ p, params, body, key }) => app.unload(p, { ...body, cycleId: params[0] }, key));
  r("/v1/sterilizer-devices", ({ p }) => app.devices(p, {}));
  r("/v1/dashboard/plans", ({ p }) => app.planPipeline(p, {}));
  w("/v1/plans/:id/follow-up", ({ p, params, body, key }) => app.planFollowUp(p, { ...body, planId: params[0] }, key));
  w("/v1/recall-reminders", ({ p, body, key }) => app.recallRemindBatch(p, body, key));
  add("POST", "/v1/reminders/run", async ({ p }) => { if (!p.permissions.includes("dental.admin") && p.role !== "KIORLY_ADMIN") throw new DomainError("FORBIDDEN", "missing dental.admin"); return app.runReminders(p.orgId); }, { read: true });
  // clinical records
  w("/v1/notes", ({ p, body, key }) => app.noteDraft(p, body, key));
  w("/v1/notes/:id", ({ p, params, body, key }) => app.noteEdit(p, { ...body, noteId: params[0] }, key), "PUT");
  w("/v1/notes/:id/sign", ({ p, params, body, key }) => app.noteSign(p, { ...body, noteId: params[0] }, key));
  r("/v1/patients/:ref/notes", ({ p, params }) => app.noteList(p, { patientRef: params[0]! }));
  w("/v1/consent-templates", ({ p, body, key }) => app.tplCreate(p, body, key));
  w("/v1/consent-templates/seed", ({ p, key }) => app.tplSeed(p, {}, key));
  r("/v1/consent-templates", ({ p }) => app.tplList(p, {}));
  w("/v1/consent-templates/:id", ({ p, params, body, key }) => app.tplEdit(p, { ...body, templateId: params[0] }, key), "PUT");
  w("/v1/consent-templates/:id/approve", ({ p, params, body, key }) => app.tplApprove(p, { ...body, templateId: params[0] }, key));
  w("/v1/consents", ({ p, body, key }) => app.csSign(p, body, key));
  w("/v1/consents/:id/withdraw", ({ p, params, body, key }) => app.csWithdraw(p, { ...body, consentId: params[0] }, key));
  r("/v1/patients/:ref/consents", ({ p, params }) => app.csList(p, { patientRef: params[0]! }));
  w("/v1/prescriptions", ({ p, body, key }) => app.rxDraft(p, body, key));
  w("/v1/prescriptions/:id/issue", ({ p, params, body, key }) => app.rxIssue(p, { ...body, prescriptionId: params[0] }, key));
  w("/v1/prescriptions/:id/cancel", ({ p, params, body, key }) => app.rxCancel(p, { ...body, prescriptionId: params[0] }, key));
  w("/v1/prescriptions/:id/handoff", ({ p, params, body, key }) => app.rxHandoff(p, { ...body, prescriptionId: params[0] }, key));
  r("/v1/patients/:ref/prescriptions", ({ p, params }) => app.rxList(p, { patientRef: params[0]! }));
  add("POST", "/v1/attachments", ({ p, body, key }) => app.atUpload(p, body, key), { big: true });
  r("/v1/patients/:ref/attachments", ({ p, params, query }) => app.atList(p, { patientRef: params[0]!, ...(query.get("tooth") ? { tooth: Number(query.get("tooth")) } : {}) }));
  r("/v1/attachments/:id/content", async ({ p, params }): Promise<RawReply> => { const a = await app.atGet(p, { attachmentId: params[0]! }); return { __raw: true, headers: { "content-type": a.mime, "content-disposition": `attachment; filename="${a.filename.replace(/"/g, "")}"`, "x-content-type-options": "nosniff", "cache-control": "private, no-store" }, body: a.data }; });
  w("/v1/attachments/:id/archive", ({ p, params, body, key }) => app.atArchive(p, { ...body, attachmentId: params[0] }, key));
  w("/v1/specialty/endo", ({ p, body, key }) => app.endo(p, body, key));
  w("/v1/specialty/implants", ({ p, body, key }) => app.implantPlan(p, body, key));
  w("/v1/specialty/implants/:id/place", ({ p, params, body, key }) => app.implantPlace(p, { ...body, recordId: params[0] }, key));
  w("/v1/specialty/implants/:id/events/:event", ({ p, params, body, key }) => app.implantDo(p, { ...body, recordId: params[0], event: params[1] }, key));
  w("/v1/specialty/ortho", ({ p, body, key }) => app.orthoOpen(p, body, key));
  w("/v1/specialty/ortho/:id/events/:event", ({ p, params, body, key }) => app.orthoDo(p, { ...body, recordId: params[0], event: params[1] }, key));
  w("/v1/specialty/pediatric", ({ p, body, key }) => app.pedi(p, body, key));
  w("/v1/specialty/surgery", ({ p, body, key }) => app.surgery(p, body, key));
  r("/v1/patients/:ref/specialty", ({ p, params, query }) => app.spList(p, { patientRef: params[0]!, ...(query.get("kind") ? { kind: query.get("kind")! } : {}) }));
  // money
  w("/v1/config/fee-schedule", ({ p, body, key }) => app.feeSet(p, body, key), "PUT");
  r("/v1/sterilizer-cycles", ({ p }) => app.cycleList(p, {}));
  r("/v1/packs", ({ p }) => app.packList(p, {}));
  r("/v1/admin/health", ({ p }) => app.health(p, {}));
  r("/v1/catalog/localization", ({ p }) => app.localization(p, {}));
  r("/v1/catalog/procedures", ({ p }) => app.catalogue(p, {}));
  w("/v1/invoices", ({ p, body, key }) => app.invDraft(p, body, key));
  r("/v1/invoices", ({ p, query }) => app.invList(p, { ...(query.get("patientRef") ? { patientRef: query.get("patientRef")! } : {}), ...(query.get("status") ? { status: query.get("status")! } : {}) }));
  r("/v1/invoices/:id", ({ p, params }) => app.invGet(p, { invoiceId: params[0]! }));
  w("/v1/invoices/:id/issue", ({ p, params, body, key }) => app.invIssue(p, { ...body, invoiceId: params[0] }, key));
  w("/v1/invoices/:id/payments", ({ p, params, body, key }) => app.invPay(p, { ...body, invoiceId: params[0] }, key));
  w("/v1/invoices/:id/refunds", ({ p, params, body, key }) => app.invRefund(p, { ...body, invoiceId: params[0] }, key));
  // ADR-113: refunds and write-offs are asked for by one person and approved by another
  w("/v1/money-approvals", ({ p, body, key }) => app.moneyAsk(p, body, key));
  r("/v1/money-approvals", ({ p, query }) => app.moneyAsks(p, { ...(query.get("state") ? { state: query.get("state")! } : {}) }));
  w("/v1/money-approvals/:id/decision", ({ p, params, body, key }) => app.moneyDecide(p, { ...body, approvalId: params[0] }, key));
  r("/v1/accounting/accrual", ({ p, query }) => app.accrual(p, Object.fromEntries(["from", "to", "offset", "limit"].filter((k) => query.get(k)).map((k) => [k, query.get(k)!]))));
  w("/v1/invoices/:id/void", ({ p, params, body, key }) => app.invVoid(p, { ...body, invoiceId: params[0] }, key));
  w("/v1/payers/:id", ({ p, params, body, key }) => app.payerSet(p, { ...body, payerId: params[0] }, key), "PUT");
  r("/v1/payers", ({ p }) => app.payerList(p, {}));
  w("/v1/patients/:ref/coverage", ({ p, params, body, key }) => app.coverageSet(p, { ...body, patientRef: params[0] }, key), "PUT");
  r("/v1/patients/:ref/coverage", ({ p, params }) => app.coverageList(p, { patientRef: params[0]! }));
  w("/v1/claims", ({ p, body, key }) => app.clDraft(p, body, key));
  r("/v1/claims", ({ p, query }) => app.clList(p, { ...(query.get("patientRef") ? { patientRef: query.get("patientRef")! } : {}), ...(query.get("state") ? { state: query.get("state")! } : {}) }));
  w("/v1/claims/:id/events/:event", ({ p, params, body, key }) => app.clDo(p, { ...body, claimId: params[0], event: params[1] }, key));
  r("/v1/dashboard", ({ p }) => app.dashboard(p, {}));
  r("/v1/reports", ({ p, query }) => app.reports(p, { ...(query.get("from") ? { from: query.get("from")! } : {}), ...(query.get("to") ? { to: query.get("to")! } : {}) }));
  r("/v1/reports/invoices.csv", async ({ p, query }): Promise<RawReply> => { const o = await app.csv(p, { ...(query.get("from") ? { from: query.get("from")! } : {}), ...(query.get("to") ? { to: query.get("to")! } : {}) }); return { __raw: true, headers: { "content-type": csvWriter.CSV_MIME, "content-disposition": `attachment; filename="${o.filename}"`, "cache-control": "private, no-store" }, body: o.csv }; });
  // Wave 2 world-class rows (wc-clinical.ts, wc-practice.ts); every operation checks its own permission and flag
  const wc = app.wc, px = app.px; const q = (x: URLSearchParams) => Object.fromEntries(x.entries());
  r("/v1/calendar", ({ p, query }) => wc.calendar(p, q(query) as never));
  w("/v1/appointments/:id/move", ({ p, params, body, key }) => wc.moveAppointment(p, { ...body, appointmentId: params[0] }, key));
  w("/v1/plans/:id/options", ({ p, params, body, key }) => wc.addPlanOption(p, { ...body, basePlanId: params[0] }, key));
  r("/v1/plans/:id/options", ({ p, params }) => wc.planOptions(p, { planId: params[0]! } as never));
  r("/v1/worklists/unscheduled", ({ p }) => wc.unscheduledWorklist(p, {} as never));
  r("/v1/reports/case-acceptance", ({ p, query }) => wc.caseAcceptanceOp(p, q(query) as never));
  w("/v1/provider-splits", ({ p, body, key }) => wc.splitSet(p, body, key), "PUT");
  r("/v1/provider-splits/:ref/statement", ({ p, params, query }) => wc.splitStatement(p, { ...q(query), providerRef: params[0] } as never));
  w("/v1/attachments/:id/annotations", ({ p, params, body, key }) => wc.annotateImage(p, { ...body, attachmentId: params[0] }, key));
  r("/v1/attachments/:id/annotations", ({ p, params }) => wc.listAnnotations(p, { attachmentId: params[0]! } as never));
  r("/v1/patients/:ref/photo-compare", ({ p, params, query }) => wc.photoCompare(p, { ...q(query), patientRef: params[0] } as never));
  r("/v1/imaging/studies/:uid/viewer-link", ({ p, params }) => wc.viewerLink(p, { studyUid: params[0]! } as never));
  // S04 pay-by-link (flag dental.kiorly_pay, OFF until live payments open): staff create, list, revoke; the payer opens the link and starts the payment
  w("/v1/invoices/:id/pay-links", ({ p, params, body, key }) => app.payLinkCreate(p, { ...body, invoiceId: params[0] }, key));
  r("/v1/invoices/:id/pay-links", ({ p, params }) => app.payLinkList(p, { invoiceId: params[0]! }));
  w("/v1/pay-links/:id/revoke", ({ p, params, body, key }) => app.payLinkRevoke(p, { ...body, linkId: params[0] }, key));
  add("GET", "/v1/public/pay-links/:org/:token", ({ params }) => app.payLinkShow(params[0]!, params[1]!), { auth: false, read: true });
  add("POST", "/v1/public/pay-links/:org/:token/start", ({ params, body }) => app.payLinkStart(params[0]!, params[1]!, body ?? {}), { auth: false, read: true });
  // S08 provider replies to Kiorly reviews (KVF 1.11): list this practice's reviews, reply once per review (editable)
  r("/v1/reviews", ({ p, query }) => app.reviewsList(p, { page: query.get("page") ?? 1, unreplied: query.get("unreplied") === "true" }));
  w("/v1/reviews/:id/reply", ({ p, params, body, key }) => app.reviewReply(p, { ...body, reviewId: params[0] }, key), "PUT");
  // Medical travel agency requests (flag dental.agency_requests, launch-locked off): list and answer
  r("/v1/agency-requests", ({ p }) => app.agencyRequestsList(p, {}));
  w("/v1/agency-requests/:id/response", ({ p, params, body, key }) => app.agencyRequestRespond(p, { ...body, requestId: params[0] }, key));
  // E32 Kiorly Pay payouts reconciled with bank lines (engines reconcile)
  w("/v1/payouts", ({ p, body, key }) => app.payoutImport(p, body, key));
  w("/v1/bank-lines", ({ p, body, key }) => app.bankLines(p, body, key));
  w("/v1/reconciliations", ({ p, body, key }) => app.reconRun(p, body, key));
  w("/v1/reconciliations/matches", ({ p, body, key }) => app.reconManualMatch(p, body, key));
  // E20 procedure terminology (engines terminology over Dental's working codes and the Kiorly-curated catalogue mirror)
  r("/v1/procedures/terminology", ({ p, query }) => app.procedureSearch(p, { q: query.get("q") ?? "", lang: query.get("lang") ?? "en", system: query.get("system") ?? "" }));
  r("/v1/procedures/lookup", ({ p, query }) => app.procedureLookup(p, { system: query.get("system") ?? "KD", code: query.get("code") ?? "" }));
  w("/v1/reference/sync", async ({ p }) => { if (p.role !== "KIORLY_ADMIN") throw new DomainError("FORBIDDEN", "platform operations only: the reference list serves every practice"); return app.referenceSync(); });
  // E22 clinical safety rules (engines safetyRules; none ship until a clinician approves them)
  w("/v1/safety/rules", ({ p, body, key }) => app.safetyRuleDraft(p, body, key));
  r("/v1/safety/rules", ({ p }) => app.safetyRuleList(p, {}));
  w("/v1/safety/rules/:id/:version/approve", ({ p, params, key }) => app.safetyRuleApprove(p, { ruleId: params[0], version: params[1] }, key));
  add("POST", "/v1/safety/check", ({ p, body }) => app.safetyCheck(p, body ?? {}), { read: true });
  // E10 look-up by national id or phone through blind-index tokens (this practice only)
  add("POST", "/v1/patients/identity-lookup", ({ p, body }) => app.patientIdentityLookup(p, body ?? {}), { read: true });
  // S17 sealed documents: issue (records the hash under a verification code), download the PDF, public check of a code (no patient data)
  w("/v1/documents", ({ p, body, key }) => app.docIssue(p, body, key));
  r("/v1/documents/:code/pdf", async ({ p, params }): Promise<RawReply> => { const o = await app.docPdf(p, { code: params[0]! }); return { __raw: true, headers: { "content-type": "application/pdf", "content-disposition": `attachment; filename="${o.filename}"`, "cache-control": "private, no-store", "x-content-type-options": "nosniff" }, body: o.bytes }; });
  // Branded public page (PASSPORT_SCALE_01 section 08, flag dental.passport_portal, launch-locked OFF). Staff: /v1/passport-portal/*; public: /v1/public/portal/:slug (JSON) and /p/:slug (HTML).
  // Every case that is not a published page of an active practice with the flag ON answers the same 404, byte for byte.
  r("/v1/passport-portal/portal", ({ p }) => app.passportPortalGet(p, {}));
  w("/v1/passport-portal/portal", ({ p, body, key }) => app.passportPortalSave(p, body ?? {}, key), "PUT");
  w("/v1/passport-portal/portal/publish", ({ p, key }) => app.passportPortalPublish(p, {}, key));
  w("/v1/passport-portal/portal/unpublish", ({ p, key }) => app.passportPortalUnpublish(p, {}, key));
  r("/v1/passport-portal/portal/qr", ({ p, query }) => app.passportPortalQr(p, { source: query.get("source") ?? "poster" }));
  add("GET", "/v1/public/portal/:slug", async ({ params }): Promise<RawReply> => {
    const pp = await app.passportPortalPublic(String(params[0]).toLowerCase());
    if (!pp) return { __raw: true, status: 404, headers: { "content-type": "application/json", "cache-control": "no-store", "x-robots-tag": "noindex, nofollow", "x-content-type-options": "nosniff" }, body: JSON.stringify({ error: "NOT_FOUND", code: "NOT_FOUND" }) };
    return { __raw: true, headers: { "content-type": "application/json", "cache-control": "public, max-age=60", "x-robots-tag": "index, follow", "x-content-type-options": "nosniff" }, body: JSON.stringify(pp) };
  }, { auth: false, read: true });
  add("GET", "/p/:slug", async ({ params, query, headers }): Promise<RawReply> => {
    const locale = pickLocale(query.get("l"), String(headers["accept-language"] ?? ""));
    const pp = await app.passportPortalPublic(String(params[0]).toLowerCase());
    const out = pp ? renderPortal(pp, locale, publicBaseFor(opts.publicBaseUrl, String(headers.host ?? ""), String(headers["x-forwarded-proto"] ?? ""))) : renderNotFound(locale);
    return { __raw: true, status: out.status, headers: { ...out.headers, vary: "accept-language" }, body: out.body };
  }, { auth: false, read: true });
  add("GET", "/v1/public/documents/:org/:code", ({ params }) => app.verifyDocument(params[0]!, params[1]!), { auth: false, read: true });
  r("/v1/patients/:ref/perio", ({ p, params }) => wc.perioList(p, { patientRef: params[0]! }));
  w("/v1/credentials", ({ p, body, key }) => app.st.credRecord(p, body, key));
  r("/v1/credentials", ({ p }) => app.st.credList(p, {}));
  r("/v1/credentials/alerts", ({ p }) => app.st.credAlerts(p, {}));
  w("/v1/credentials/:id/verify", ({ p, params, body, key }) => app.st.credVerify(p, { ...body, credentialId: params[0] }, key));
  w("/v1/credentials/:id/revoke", ({ p, params, body, key }) => app.st.credRevoke(p, { ...body, credentialId: params[0] }, key));
  r("/v1/credentials/standing/:staffRef", ({ p, params }) => app.st.credStanding(p, { staffRef: params[0] }));
  r("/v1/patients/:ref/perio-trend", ({ p, params }) => wc.perioTrend(p, { patientRef: params[0]! } as never));
  r("/v1/lab-readiness", ({ p, query }) => wc.labReadinessOp(p, q(query)));
  w("/v1/rx-templates/seed", ({ p, body, key }) => wc.rxSeed(p, body, key));
  w("/v1/rx-templates", ({ p, body, key }) => wc.rxCreate(p, body, key));
  w("/v1/rx-templates/:id/approve", ({ p, params, body, key }) => wc.rxApprove(p, { ...body, templateId: params[0] }, key));
  r("/v1/rx-templates", ({ p }) => wc.rxList(p, {} as never));
  w("/v1/rx-templates/:id/prescribe", ({ p, params, body, key }) => wc.rxFrom(p, { ...body, templateId: params[0] }, key));
  w("/v1/service/plans/:id/accept", ({ p, params, body, key }) => wc.patientAcceptPlan(p, { ...body, planId: params[0] }, key));
  r("/v1/booking/slots", ({ p, query }) => px.bookingSlots(p, q(query) as never));
  w("/v1/booking/holds", ({ p, body, key }) => px.bookingHold(p, body, key));
  w("/v1/booking/holds/:id/confirm", ({ p, params, body, key }) => px.bookingConfirm(p, { ...body, holdId: params[0] }, key));
  w("/v1/booking/holds/:id/release", ({ p, params, body, key }) => px.bookingRelease(p, { ...body, holdId: params[0] }, key));
  w("/v1/booking/holds/expire", ({ p, body, key }) => px.bookingSweep(p, body, key));
  w("/v1/waitlist", ({ p, body, key }) => px.waitJoin(p, body, key));
  r("/v1/waitlist", ({ p }) => px.waitList(p, {} as never));
  w("/v1/waitlist/offers", ({ p, body, key }) => px.waitOffer(p, body, key));
  w("/v1/waitlist/offers/:slot/answer", ({ p, params, body, key }) => px.waitAnswer(p, { ...body, slotRef: params[0] }, key));
  w("/v1/forms/templates", ({ p, body, key }) => px.formCreate(p, body, key));
  r("/v1/forms/templates", ({ p }) => px.formList(p, {} as never));
  w("/v1/forms/templates/:id/publish", ({ p, params, body, key }) => px.formPublish(p, { ...body, templateId: params[0] }, key));
  w("/v1/forms/templates/:id/revise", ({ p, params, body, key }) => px.formRevise(p, { ...body, templateId: params[0] }, key));
  w("/v1/forms/submissions", ({ p, body, key }) => px.formSubmit(p, body, key));
  r("/v1/patients/:ref/forms", ({ p, params }) => px.formHistory(p, { patientRef: params[0]! }));
  w("/v1/invoices/:id/instalment-plan", ({ p, params, body, key }) => px.instalPlan(p, { ...body, invoiceId: params[0] }, key));
  r("/v1/invoices/:id/instalment-plan", ({ p, params }) => px.instalStatus(p, { invoiceId: params[0]! }));
  w("/v1/insurance/eligibility", ({ p, body, key }) => px.eligibility(p, body, key));
  add("POST", "/v1/insurance/share", ({ p, body }) => px.insuranceShare(p, body), { read: true });
  w("/v1/insurance/preauths", ({ p, body, key }) => px.preauth(p, body, key));
  r("/v1/followups/due", ({ p }) => px.followups(p, {} as never));
  w("/v1/feedback", ({ p, body, key }) => px.fbSubmit(p, body, key));
  w("/v1/followups/queue", ({ p, body, key }) => px.followupQueue(p, body, key));
  w("/v1/appointments/:id/feedback-invite", ({ p, params, body, key }) => px.feedbackInvite(p, { ...body, appointmentId: params[0] }, key));
  r("/v1/feedback/summary", ({ p }) => px.fbSummary(p, {} as never));
  w("/v1/complaints/:id/move", ({ p, params, body, key }) => px.complaintMove(p, { ...body, ticketId: params[0] }, key));
  /** Spreadsheet downloads use the shared engines xlsxWriter (no local writer). */
  const xlsx = (name: string, body: Buffer): RawReply => ({ __raw: true, headers: { "content-type": xlsxWriter.XLSX_MIME, "content-disposition": `attachment; filename="${name}"`, "cache-control": "private, no-store" }, body });
  r("/v1/analytics/kpis", async ({ p, query }) => {
    const fmt = query.get("format"); const o = await px.kpis(p, { ...q(query), csv: fmt === "csv" } as never) as Rec;
    if (fmt === "xlsx") return xlsx("dental-kpis.xlsx", xlsxWriter.xlsxWorkbook([{ name: "KPIs", freezeHeader: true, autoFilter: true, columns: [{ header: "kpi" }, { header: "group" }, { header: "numerator", kind: "integer" }, { header: "denominator", kind: "integer" }, { header: "value", kind: "number" }], rows: (o.kpis as Rec[]).map((v) => [v.id, v.group, v.numerator, v.denominator, v.value]) }], { title: "Kiorly Dental KPIs" }));
    return o.csv ? { __raw: true, headers: { "content-type": "text/csv; charset=utf-8", "content-disposition": `attachment; filename="${o.filename}"` }, body: o.csv } satisfies RawReply : o;
  });
  w("/v1/inventory/items", ({ p, body, key }) => px.invDefine(p, body, key));
  w("/v1/inventory/receipts", ({ p, body, key }) => px.invReceive(p, body, key));
  w("/v1/inventory/consumptions", ({ p, body, key }) => px.invConsume(p, body, key));
  w("/v1/inventory/adjustments", ({ p, body, key }) => px.invAdjust(p, body, key));
  r("/v1/inventory", ({ p }) => px.invView(p, {} as never));
  w("/v1/purchase-orders", ({ p, body, key }) => px.poFromReorder(p, body, key));
  r("/v1/purchase-orders", ({ p }) => px.poList(p, {} as never));
  w("/v1/purchase-orders/:id/approve", ({ p, params, body, key }) => px.poApprove(p, { ...body, poId: params[0] }, key));
  w("/v1/purchase-orders/:id/receipts", ({ p, params, body, key }) => px.poReceive(p, { ...body, poId: params[0] }, key));
  w("/v1/equipment-assets", ({ p, body, key }) => px.eqRegister(p, body, key));
  w("/v1/equipment-assets/:id/maintenance", ({ p, params, body, key }) => px.eqDone(p, { ...body, assetRef: params[0] }, key));
  r("/v1/equipment-assets/due", ({ p }) => px.eqDue(p, {} as never));
  w("/v1/downtime", ({ p, body, key }) => px.downOpen(p, body, key));
  w("/v1/downtime/:id/close", ({ p, params, body, key }) => px.downClose(p, { ...body, downtimeId: params[0] }, key));
  w("/v1/telehealth", ({ p, body, key }) => px.teleCreate(p, body, key));
  r("/v1/exports/ledger", async ({ p, query }) => { const o = await px.ledger(p, { month: query.get("month") ?? "" }) as Rec;
    if (query.get("format") === "xlsx") { const NUM = new Set(["quantity", "net_amount", "vat_amount", "gross_amount"]); return xlsx(String(o.filename).replace(/\.csv$/, ".xlsx"), xlsxWriter.xlsxWorkbook([{ name: "Ledger", freezeHeader: true, autoFilter: true, columns: ledgerExport.LEDGER_EXPORT_COLUMNS.map((c) => ({ header: c, ...(NUM.has(c) ? { kind: "number" as const } : {}) })), rows: (o.rows as Rec[]).map((r) => ledgerExport.LEDGER_EXPORT_COLUMNS.map((c) => (NUM.has(c) && r[c] !== "" ? Number(r[c]) : r[c]))) }], { title: "Kiorly Dental ledger" })); }
    return query.get("format") === "csv" ? { __raw: true, headers: { "content-type": "text/csv; charset=utf-8", "content-disposition": `attachment; filename="${o.filename}"` }, body: o.csv } satisfies RawReply : o; });
  w("/v1/data-requests", ({ p, body, key }) => px.dsrOpen(p, body, key));
  w("/v1/data-requests/:id/move", ({ p, params, body, key }) => px.dsrMove(p, { ...body, requestId: params[0] }, key));
  w("/v1/data-requests/:id/export", ({ p, params, key }) => px.dsrExport(p, { requestId: params[0]! }, key));
  r("/v1/retention/review", ({ p }) => px.retention(p, {} as never));
  w("/v1/referrals", ({ p, body, key }) => px.refReceive(p, body, key));
  w("/v1/referrals/:id/move", ({ p, params, body, key }) => px.refMove(p, { ...body, referralId: params[0] }, key));
  w("/v1/referrals/:id/links", ({ p, params, body, key }) => px.refLink(p, { ...body, referralId: params[0] }, key));
  add("GET", "/v1/public/referrals/:org/:link", ({ params, query }) => px.refOpen(params[0]!, params[1]!, query.get("s") ?? ""), { auth: false, read: true });
  w("/v1/appointments/:id/checkin-qr", ({ p, params, body, key }) => px.qrIssue(p, { ...body, appointmentId: params[0] }, key));
  add("POST", "/v1/public/checkin/:org", ({ params, body }) => px.qrCheckin(params[0]!, String(body?.token ?? "")), { auth: false, read: true });
  // onboarding (platform admin) and the patient-app service plane
  r("/v1/admin/organizations/:id/onboarding", ({ p, params }) => app.onboardingStatus(p, { orgId: params[0]! }));
  w("/v1/admin/onboard", ({ p, body, key }) => app.onboard(p, body, key));
  w("/v1/admin/organizations/:id/activation", ({ p, params, body, key }) => app.activateOrganization(p, { ...body, orgId: params[0] }, key));
  r("/v1/admin/organizations", ({ p }) => app.listOrganizations(p));
  r("/v1/onboarding", ({ p }) => app.onboardingStatus(p, { orgId: p.orgId }));
  // Mode B: Connect to Kiorly (shared ADR-040 intake; kind DENTAL)
  r("/v1/kiorly-connect", ({ p }) => app.kiorlyConnectGet(p, {}));
  w("/v1/kiorly-connect/terms", ({ p, body, key }) => app.kiorlyConnectAcceptTerms(p, body ?? {}, key));
  w("/v1/kiorly-connect/payout", ({ p, body, key }) => app.kiorlyConnectSetPayout(p, body ?? {}, key), "PUT");
  w("/v1/kiorly-connect/licence", ({ p, key }) => app.kiorlyConnectMarkLicence(p, {}, key));
  w("/v1/kiorly-connect/request", ({ p, body, key }) => app.kiorlyConnectRequest(p, body ?? {}, key));
  w("/v1/service/link/redeem", ({ p, body, key }) => app.redeem(p, body, key));
  w("/v1/service/link/revoke", ({ p, body, key }) => app.revokeLink(p, body, key));
  add("POST", "/v1/service/patient-home", ({ p, body }) => app.patientHome(p, body), { read: true });
  add("POST", "/v1/service/passport-proposal", ({ p, body }) => app.proposalPatientView(p, body), { read: true });
  w("/v1/service/appointment-request", ({ p, body, key }) => app.patientRequest(p, body, key));
  add("GET", "/healthz", async () => ({ ok: true }), { auth: false });
  add("GET", "/readyz", async () => { if (!(await (opts.ready?.() ?? Promise.resolve(true)))) throw new DomainError("NOT_READY", "database unavailable or migrations pending"); return { ready: true }; }, { auth: false });

  const send = (res: ServerResponse, code: number, payload: unknown, extra: Record<string, string> = {}) => { res.writeHead(code, { "content-type": "application/json", "cache-control": "no-store", "x-content-type-options": "nosniff", ...extra }); res.end(JSON.stringify(payload)); };
  const readBody = async (req: IncomingMessage, limit: number): Promise<Rec> => {
    const chunks: Buffer[] = []; let size = 0;
    for await (const ch of req) { size += (ch as Buffer).length; if (size > limit) throw new DomainError("BAD_REQUEST", "body too large"); chunks.push(ch as Buffer); }
    if (!chunks.length) return {};
    try { const b = JSON.parse(Buffer.concat(chunks).toString()); if (b && typeof b === "object" && !Array.isArray(b)) return b; } catch { /* fall through */ }
    throw new DomainError("BAD_REQUEST", "body must be a JSON object");
  };
  const WEB = resolve(opts.webRoot ?? join(import.meta.dirname, "../../dental-web/public"));
  // The shared Kiorly staff design system (kiorly-ui.css, theme.js, passport-pkce.js, fonts/) is not copied into this repository: it ships in the versioned
  // @kiorly/vertical-framework package (web/) and is served from there; a file of the same name under WEB would win (none exists, test/kiorly-ui-shared).
  const SHARED = resolve(fileURLToPath(new URL("./web", import.meta.resolve("@kiorly/vertical-framework/package.json"))));
  // brand/: the official Kiorly marks, the Dental lockups, favicons and the Jost brand font (KVF 1.12.0); Dental keeps no logo file of its own (checkBrand)
  const SHARED_FILES = /^(kiorly-ui\.css|kiorly-tokens\.css|kiorly-brand\.css|theme\.js|passport-pkce\.js|fonts\/[a-z0-9.-]+\.woff2|brand\/(?:dental\/)?[A-Za-z0-9_.-]+\.(?:svg|png|ico)|brand\/fonts\/Jost_[A-Za-z0-9]+\.ttf)$/;
  // The four-language contract (@kiorly/contracts/i18n) is served from the installed package, never copied into the web folder (same pattern as the shared staff design system).
  const I18N_DIR = resolve(fileURLToPath(new URL(".", import.meta.resolve("@kiorly/contracts/i18n"))));
  const I18N_FILES = /^kiorly-i18n\/(i18n\.js|chunk-[A-Z0-9]+\.js)$/;
  // The Document Capture SDK (@kiorly/document-capture, vendored) is likewise served from the installed package: its ESM build only, .js files, no react entry, never copied.
  const CAPTURE_DIR = resolve(fileURLToPath(new URL(".", import.meta.resolve("@kiorly/document-capture"))));
  const CAPTURE_FILES = /^kiorly-document-capture\/(?!react\/)(?:[A-Za-z0-9_-]+\/)*[A-Za-z0-9_-]+\.js$/;
  const MIME: Record<string, string> = { ".html": "text/html; charset=utf-8", ".css": "text/css; charset=utf-8", ".js": "text/javascript; charset=utf-8", ".svg": "image/svg+xml", ".json": "application/json", ".ico": "image/x-icon", ".png": "image/png", ".woff2": "font/woff2", ".ttf": "font/ttf", ".bin": "application/octet-stream" };
  const CSP = "default-src 'none'; script-src 'self'; style-src 'self'; img-src 'self' blob: data:; font-src 'self'; connect-src 'self'; base-uri 'none'; form-action 'none'; frame-ancestors 'none'";
  /** Static workspace: GET /app/* only, traversal-safe, strict CSP (no inline script, no third-party origins). */
  const serveStatic = async (pathname: string, res: ServerResponse) => {
    const rel = pathname === "/app" || pathname === "/app/" ? "index.html" : pathname.slice("/app/".length);
    const fromContract = I18N_FILES.test(rel), fromCapture = CAPTURE_FILES.test(rel);
    const base = fromContract ? I18N_DIR : fromCapture ? CAPTURE_DIR : SHARED_FILES.test(rel) ? SHARED : WEB;
    const file = fromContract ? resolve(base, rel.slice("kiorly-i18n/".length)) : fromCapture ? resolve(base, rel.slice("kiorly-document-capture/".length)) : resolve(base, normalize(rel));
    if (!file.startsWith(base + "/") || !MIME[extname(file)]) return send(res, 404, { error: "NOT_FOUND", code: "NOT_FOUND" });
    let data: Buffer; try { data = await readFile(file); } catch { return send(res, 404, { error: "NOT_FOUND", code: "NOT_FOUND" }); }
    res.writeHead(200, { "content-type": MIME[extname(file)]!, "cache-control": "no-store", "content-security-policy": CSP, "x-content-type-options": "nosniff", "referrer-policy": "no-referrer", "permissions-policy": "camera=(), microphone=(), geolocation=()" }); res.end(data);
  };
  const loopback = (a?: string) => a === "127.0.0.1" || a === "::1" || a === "::ffff:127.0.0.1";
  const server = createServer(async (req, res) => {
    const t0 = Date.now(); let pattern = "unmatched"; let who = "-"; let code = 200;
    try {
      const url = new URL(req.url ?? "/", "http://x");
      const origin = req.headers.origin;
      // the header carries the configured allow-list entry, never the request's own value (semgrep cors-misconfiguration, weekly scan 47245319669)
      const allowedOrigin = origin ? opts.corsOrigins?.find((o) => o === origin) : undefined;
      if (allowedOrigin) { res.setHeader("access-control-allow-origin", allowedOrigin); res.setHeader("vary", "origin"); res.setHeader("access-control-allow-headers", "authorization, content-type, idempotency-key, x-kiorly-workspace-context"); res.setHeader("access-control-allow-methods", "GET, POST, PUT, OPTIONS"); }
      if (req.method === "OPTIONS") { res.writeHead(204); return res.end(); }
      if (req.method === "GET" && url.pathname === "/") { res.writeHead(302, { location: "/app/" }); return res.end(); }
      if (req.method === "GET" && (url.pathname === "/app" || url.pathname.startsWith("/app/"))) return await serveStatic(url.pathname, res);
      if (req.method === "GET" && url.pathname === "/metrics") {
        const tok = req.headers.authorization?.replace(/^Bearer /, "");
        if (opts.metricsToken ? tok !== opts.metricsToken : !loopback(req.socket.remoteAddress)) return send(res, 403, { error: "FORBIDDEN", code: "FORBIDDEN" });
        res.writeHead(200, { "content-type": "text/plain; version=0.0.4", "cache-control": "no-store" }); return res.end(metrics.render(await (opts.scrapeGauges?.() ?? Promise.resolve({}))));
      }
      if (url.pathname.startsWith("/api/v1/marketplace/v1/")) {
        if (opts.db) {
          // R10-15: POST /plans/prices signs over the raw body (GET billing/plans use empty body).
          let rawBody = "";
          if ((req.method ?? "GET").toUpperCase() !== "GET" && (req.method ?? "").toUpperCase() !== "HEAD") {
            const chunks: Buffer[] = []; let size = 0;
            for await (const ch of req) { size += (ch as Buffer).length; if (size > 1_000_000) return send(res, 413, { code: "TOO_LARGE", message: "body too large" }); chunks.push(ch as Buffer); }
            rawBody = Buffer.concat(chunks).toString();
          }
          const partner = await handlePartnerMarketplaceRead(opts.db, { method: req.method ?? "GET", path: url.pathname, headers: req.headers, query: url.searchParams, rawBody });
          if (partner) return send(res, partner.status, partner.body);
        }
      }
      if (url.pathname.startsWith(SITE_SERVICE_PATH)) { // V6-B06: provider websites, signed over the raw bytes with their own credential
        const chunks: Buffer[] = []; let size = 0;
        for await (const ch of req) { size += (ch as Buffer).length; if (size > 64 * 1024) return send(res, 413, { code: "TOO_LARGE", message: "body too large" }); chunks.push(ch as Buffer); }
        pattern = `${SITE_SERVICE_PATH}:action`;
        return send(res, 200, await app.siteServiceRequest({ method: req.method ?? "GET", path: url.pathname, headers: req.headers, rawBody: Buffer.concat(chunks).toString() }));
      }
      if (url.pathname.startsWith("/vertical/v1/")) { // contracts 1.57.0 (KVF router, vertical.ts): signed over the raw bytes, answered in the contract's own error shape
        const chunks: Buffer[] = []; let size = 0;
        for await (const ch of req) { size += (ch as Buffer).length; if (size > 2 * 1024 * 1024) return send(res, 413, { code: "TOO_LARGE", message: "body too large" }); chunks.push(ch as Buffer); }
        const out = await app.verticalRequest({ method: req.method ?? "GET", path: url.pathname.slice("/vertical/v1".length), query: url.searchParams, headers: req.headers, rawBody: Buffer.concat(chunks).toString() });
        return send(res, out.status, out.body);
      }
      const route = routes.find((x) => x.method === req.method && x.re.test(url.pathname));
      if (!route) { code = 404; return send(res, 404, { error: "NOT_FOUND", code: "NOT_FOUND" }); }
      pattern = route.path;
      // 1. authentication, before anything else (including the body)
      const p = route.auth ? tokens.verify(req.headers.authorization?.replace(/^Bearer /, "")) : (undefined as unknown as Principal);
      who = p ? `${p.orgId}` : "-";
      if (p?.role === "STAFF" && workspaceGateOn() && await staffWorkspaceStale(app, p, req.headers[WORKSPACE_HEADER])) throw new DomainError("WORKSPACE_STALE", "This workspace changed. Open it again from the workspace switcher.");
      if (p?.role === "PATIENT" && !route.path.startsWith("/v1/me/")) throw new DomainError("FORBIDDEN", "a patient token reaches only the patient's own /v1/me/ routes");
      if (route.path === "/v1/pay/callbacks") { // WS5: the signature covers the raw bytes
        const chunks: Buffer[] = []; let size = 0; for await (const ch of req) { size += (ch as Buffer).length; if (size > 1_000_000) throw new DomainError("BAD_REQUEST", "body too large"); chunks.push(ch as Buffer); }
        return send(res, 200, await app.kpCallback(Buffer.concat(chunks).toString(), req.headers));
      }
      if (route.path === "/api/v1/webhooks/kiorly/communications") { // ADR-101 hub callback: the signature covers the raw bytes, so they are read as they are
        const chunks: Buffer[] = []; let size = 0; for await (const ch of req) { size += (ch as Buffer).length; if (size > 1_000_000) throw new DomainError("BAD_REQUEST", "body too large"); chunks.push(ch as Buffer); }
        return send(res, 200, await app.receiveCommsStatus(Buffer.concat(chunks).toString(), req.headers));
      }
      const body = await readBody(req, route.big ? 9_500_000 : 1_000_000);
      const key = String(req.headers["idempotency-key"] ?? "");
      if (route.needsKey && route.auth && !/^[A-Za-z0-9_.:~-]{8,120}$/.test(key)) throw new DomainError("IDEMPOTENCY_KEY_REQUIRED", "send an Idempotency-Key header (8 to 120 characters)");
      const out = await route.h({ headers: req.headers, p, body, params: route.re.exec(url.pathname)!.slice(1).map(decodeURIComponent), query: url.searchParams, key });
      if (out && typeof out === "object" && (out as RawReply).__raw) { const o = out as RawReply; res.writeHead(o.status ?? 200, o.headers); return res.end(o.body); }
      send(res, 200, out);
    } catch (e) {
      code = status(e);
      const d = asDomainError(e);
      const g = asGateError(e);
      send(res, code, d ? { error: d.code, code: d.code, message: d.message, ...(g?.details ?? {}) } : { error: "INTERNAL", code: "INTERNAL" });
      if (code === 500) console.error(e);
    } finally {
      metrics.observe(req.method ?? "-", pattern, code, Date.now() - t0);
      // One structured line per request: route pattern, status, duration, tenant. Never a body, a query string, a name or an id from the path.
      opts.log?.(JSON.stringify({ t: new Date().toISOString(), m: req.method, route: pattern, status: code, ms: Date.now() - t0, org: who }));
    }
  });
  /** The registered routes, for contract tests (the tenant isolation sweep walks every one). */
  return Object.assign(server, { routeTable: routes.map((r) => ({ method: r.method, path: r.path, auth: r.auth })) });
}
