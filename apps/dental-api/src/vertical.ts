import { createHash } from "node:crypto";
import { localDate } from "./clinic-time.ts";
import { verifyKiorlyRequest } from "@kiorly/contracts";
import { DomainError, canonicalJson, depositFor, handleVerticalRequest } from "@kiorly/vertical-framework";
import type { DepositPolicy, FormDue, FormTemplate, Hold, Service, Slot, VerticalPorts, VerticalRequest } from "@kiorly/vertical-framework";
import { acceptPlan, ageYearsAt, consentSupports, procedure, signConsent } from "@kiorly/dental-domain";
import type { ConsentRecord, ConsentTemplate, PriceList, TreatmentPlan } from "@kiorly/dental-domain";
import type { Principal } from "./auth.ts";
import { effectiveFlags, loadConfig, patientDob } from "./core.ts";
import type { Deps, Op, Rec } from "./core.ts";
import type { Tx } from "./db.ts";
import { audit } from "./db.ts";
import { emit } from "./outbox.ts";
import { BOOKABLE } from "./wc-practice.ts";
import { closeSiblingOptions } from "./wc-clinical.ts";
import type { practiceWcApi } from "./wc-practice.ts";

/**
 * Kiorly Dental on the shared `/vertical/v1` API (contracts 1.57.0; the router is KVF 1.5.0 `handleVerticalRequest`, the same one Radiology serves). This file
 * only binds the router to Dental: the marketplace HMAC of a registered Kiorly client (@kiorly/contracts verifyKiorlyRequest, replayed nonces refused), which
 * practices a client may reach (connected to Kiorly and open to the marketplace), the organisation's flags, and one port per route Dental serves: providers,
 * services, free slots and booking holds (S01), forms due, form templates and submissions (S03), and treatment plans with their estimate digest and the
 * acceptance wording, plus remote acceptance (S16). Programmes and the family view are not Dental's (ROUTE_NOT_SERVED). Organisation-local patient keys only.
 * Plans sit behind `dental.patient_app` (launch-locked OFF): the founder's patient-app gate stays in force until it is opened per organisation.
 */
export interface VerticalClient { clientKey: string; secret: string }
export const SERVICE_NAMES: Record<string, [string, string]> = {
  dental_consultation: ["Dental consultation", "استشارة أسنان"], dental_cleaning: ["Cleaning and polishing", "تنظيف وتلميع"], dental_emergency: ["Dental emergency visit", "زيارة طوارئ أسنان"],
  orthodontic_consultation: ["Orthodontic consultation", "استشارة تقويم"], implant_consultation: ["Implant consultation", "استشارة زراعة"], pediatric_dental_visit: ["Children's dental visit", "زيارة أسنان للأطفال"],
};
const FORM_KIND: Record<string, FormDue["kind"]> = { INTAKE: "INTAKE", MEDICAL_HISTORY: "INTAKE", QUESTIONNAIRE: "QUESTIONNAIRE", CONSENT: "CONSENT" };
const PLAN_STATE: Record<string, "PRESENTED" | "ACCEPTED" | "IN_PROGRESS" | "COMPLETED"> = { PRESENTED: "PRESENTED", ACCEPTED: "ACCEPTED", IN_PROGRESS: "IN_PROGRESS", COMPLETED: "COMPLETED" };
/** Flag per route family Dental serves; programmes and the family portal are not Dental's (those routes answer ROUTE_NOT_SERVED before any flag). */
const FLAG: Partial<Record<string, string>> = { feedback: "dental.feedback", online_booking: "dental.online_booking", digital_forms: "dental.digital_forms", insurance_claims: "dental.insurance_claims", plans: "dental.patient_app" };
const sha256 = (s: string) => createHash("sha256").update(s).digest("hex");
const header = (h: VerticalRequest["headers"], n: string) => { for (const [k, v] of Object.entries(h)) if (k.toLowerCase() === n) return String(Array.isArray(v) ? v[0] : v ?? ""); return ""; };

async function priceList(c: Tx, orgId: string): Promise<PriceList> {
  const r = (await c.query("select value from config where org_id=$1 and key='price_list' order by version desc limit 1", [orgId])).rows[0];
  return r ? r.value : { currency: "EGP", pricesMinor: {} };
}
/** The plan as the patient app shows it (PlanView): phases, sessions, the estimate and the sha256 of its canonical JSON, and the provider's approved wording. */
export function planView(plan: TreatmentPlan, prices: PriceList, wording: ConsentTemplate | null) {
  const live = plan.items.filter((i) => i.status !== "CANCELLED");
  const lines = live.map((i) => { const pr = procedure(i.procedureCode); const unit = Number.isInteger(prices.pricesMinor[i.procedureCode]) ? (prices.pricesMinor[i.procedureCode] as number) : null;
    return { code: i.procedureCode, label: `${pr?.nameEn ?? i.procedureCode}${i.tooth ? ` (${i.tooth})` : ""}`, labelAr: `${pr?.nameAr ?? i.procedureCode}${i.tooth ? ` (${i.tooth})` : ""}`, quantity: 1, unitMinor: unit, patientShareMinor: unit }; });
  const total = lines.every((l) => l.unitMinor !== null) ? lines.reduce((a, l) => a + (l.unitMinor ?? 0), 0) : null;
  const estimate = { currency: prices.currency, lines, totalMinor: total, patientShareMinor: total };
  const phases = [...new Set(live.map((i) => i.phase))].sort((a, b) => a - b).map((ph) => ({ phase: ph, title: `Phase ${ph}`, titleAr: `المرحلة ${ph}`,
    items: live.filter((i) => i.phase === ph).map((i) => ({ ref: i.id, label: procedure(i.procedureCode)?.nameEn ?? i.procedureCode, labelAr: procedure(i.procedureCode)?.nameAr ?? i.procedureCode, sessionsPlanned: i.sessionsPlanned, sessionsDone: i.sessionsDone, status: i.status })) }));
  return { planRef: plan.id, version: plan.version, kind: "TREATMENT" as const, title: "Dental treatment plan", titleAr: "خطة علاج الأسنان", state: PLAN_STATE[plan.clinical.state]!, phases, estimate, estimateSha256: sha256(canonicalJson(estimate)),
    ...(wording ? { acceptanceWording: { status: wording.status === "APPROVED" ? "APPROVED" as const : "DRAFT" as const, text: wording.bodyEn.slice(0, 4000), textAr: wording.bodyAr.slice(0, 4000) } } : {}) };
}
async function wordingOf(c: Tx, orgId: string): Promise<ConsentTemplate | null> {
  const r = (await c.query("select template from consent_templates where org_id=$1 and kind in ('TREATMENT_PLAN','GENERAL_TREATMENT') and status in ('APPROVED','DRAFT') order by case status when 'APPROVED' then 0 else 1 end, case kind when 'TREATMENT_PLAN' then 0 else 1 end limit 1", [orgId])).rows[0];
  return r ? (r.template as ConsentTemplate) : null;
}

export function verticalApi(d: Deps, op: Op, px: ReturnType<typeof practiceWcApi>) {
  const clients = new Map((d.verticalClients ?? []).map((c) => [c.clientKey, c.secret]));
  const seen = new Map<string, number>(); // nonce replay window (one instance; a shared store is a deployment item)
  const svc = (orgId: string, clientKey: string): Principal => ({ userId: `kiorly-vertical:${clientKey}`, orgId, role: "SERVICE", permissions: ["dental.patient_service"], via: "KIORLY_VERTICAL" });
  const toHold = (h: Rec): Hold => ({ holdId: h.holdId ?? h.id, status: h.state, expiresAt: h.holdExpiresAt, ...(h.bookingRef ? { bookingRef: h.bookingRef } : {}), ...(h.depositRequiredMinor ? { depositRequiredMinor: h.depositRequiredMinor, currency: h.currency } : {}) });

  /** S16 remote acceptance: version and estimate digest must match what the patient read; only APPROVED wording; a minor's plan stays at the clinic. */
  const accept = op({ name: "vertical-accept-plan", perm: ["dental.patient_service"], write: true, entity: "plan" }, async (x, i: Rec) => {
    const pr = (await x.c.query("select * from plans where org_id=$1 and id=$2 for update", [x.orgId, String(i.planRef)])).rows[0]; if (!pr) throw new DomainError("NOT_FOUND", "plan");
    const plan = pr.plan as TreatmentPlan; if (i.patientRef !== undefined && i.patientRef !== plan.patientRef) throw new DomainError("NOT_FOUND", "plan");
    if (plan.clinical.state !== "PRESENTED") throw new DomainError("INVALID_TRANSITION", "only a presented plan is accepted");
    const view = planView(plan, await priceList(x.c, x.orgId), await wordingOf(x.c, x.orgId));
    if (Number(i.planVersion) !== plan.version || i.estimateSha256 !== view.estimateSha256) throw new DomainError("PLAN_CHANGED", "the plan or estimate changed since the patient read it");
    const t = await wordingOf(x.c, x.orgId); if (!t || t.status !== "APPROVED") throw new DomainError("TEMPLATE_NOT_APPROVED", "no acceptance wording approved by legal review");
    if (ageYearsAt(await patientDob(x.c, x.orgId, plan.patientRef), localDate(x.now, (await x.cfg()).timezone)) < (await x.cfg()).minorAgeYears) throw new DomainError("GUARDIAN_REQUIRED", "a minor's plan is accepted at the clinic with a guardian");
    const cid = `kxv-${plan.id}-v${plan.version}`.slice(0, 80);
    const c = signConsent(t, { id: cid, patientRef: plan.patientRef, patientIsMinor: false, by: "PATIENT", signerName: "Patient (Kiorly app, verified account)", method: "TYPED", signature: `kiorly-app:${String(i.acceptedAt)}:${view.estimateSha256}`, locale: "ar", at: x.now, planId: plan.id });
    await x.c.query("insert into consents(org_id,id,patient_ref,template_id,kind,consent) values($1,$2,$3,$4,$5,$6) on conflict do nothing", [x.orgId, cid, plan.patientRef, t.id, t.kind, JSON.stringify({ ...c, channel: "PATIENT_APP", estimateSha256: view.estimateSha256 })]);
    if (!consentSupports(c as ConsentRecord, plan.patientRef, { planId: plan.id }).ok) throw new DomainError("CONSENT_REQUIRED", "consent");
    const a = acceptPlan(plan, { by: "PATIENT", consentRef: cid, patientIsMinor: false }, { key: x.key, actor: x.p.userId, at: x.now });
    await x.c.query("update plans set plan=$3, clinical_state=$4, rv=rv+1 where org_id=$1 and id=$2", [x.orgId, plan.id, JSON.stringify(a), a.clinical.state]);
    if (pr.option_group) await closeSiblingOptions(x, pr.option_group, plan.id);
    await emit(x.c, x.orgId, "DentalTreatmentPlanAccepted", { planId: a.id, patientRef: plan.patientRef, version: a.version, acceptedDigest: a.acceptedDigest, acceptedAt: x.now }, `DentalTreatmentPlanAccepted:${a.id}:${a.version}`, x.now);
    return { planRef: a.id, version: a.version, state: "ACCEPTED", estimateSha256: view.estimateSha256 };
  });

  const ports: VerticalPorts = {
    product: "DENTAL",
    flagKey: (f) => FLAG[f] ?? ["dental", f].join("."),
    async authenticate(r) {
      const key = header(r.headers, "x-kiorly-client-key"); const secret = clients.get(key);
      if (!secret || !verifyKiorlyRequest({ headers: r.headers as Record<string, string>, method: r.method, path: `/vertical/v1${r.path}`, ...(r.rawBody ? { body: r.rawBody } : {}), secret }).ok) throw new Error("UNAUTHENTICATED");
      const nonce = header(r.headers, "x-kiorly-nonce"); const now = Date.now();
      for (const [n, t] of seen) if (now - t > 10 * 60_000) seen.delete(n);
      if (!nonce || seen.has(`${key}:${nonce}`)) throw new Error("REPLAY"); seen.set(`${key}:${nonce}`, now);
      return { clientKey: key };
    },
    async reach(_c, orgRef) { return !!(await d.db.system((c) => c.query("select 1 from organizations where id=$1 and kiorly='CONNECTED' and marketplace_enabled", [orgRef]))).rowCount; },
    async featureOn(orgRef, key) {
      return d.db.tenant(orgRef, async (c) => { const f = effectiveFlags((await c.query("select key, enabled, gate_evidence from flag_state where org_id=$1", [orgRef])).rows); return f.has("dental.enabled") && f.has(key); });
    },
    async providers() {
      const orgs = (await d.db.system((c) => c.query("select id, name from organizations where kiorly='CONNECTED' and marketplace_enabled order by name limit 500"))).rows;
      const out = []; for (const o of orgs) out.push({ orgRef: o.id as string, name: o.name as string, timezone: (await d.db.tenant(o.id, (c) => loadConfig(c, o.id))).timezone, homeVisits: false });
      return out;
    },
    async services(orgRef) {
      return d.db.tenant(orgRef, async (c) => {
        const dep = ((await c.query("select value from config where org_id=$1 and key='booking_deposit' order by version desc limit 1", [orgRef])).rows[0]?.value ?? { kind: "NONE" }) as DepositPolicy;
        return Object.entries(BOOKABLE).map(([ref, min]): Service => ({ serviceRef: ref, name: SERVICE_NAMES[ref]![0], nameAr: SERVICE_NAMES[ref]![1], durationMinutes: min, atHome: false, priceMinor: null, currency: "EGP", depositMinor: dep.kind === "FIXED" ? depositFor(0, dep) || null : null, selfBookable: true }));
      });
    },
    async slots(orgRef, q, caller) {
      if (!BOOKABLE[q.serviceRef]) throw new DomainError("NOT_FOUND", "service");
      const p = svc(orgRef, caller.clientKey); const seenStart = new Set<string>(); const out: Slot[] = [];
      for (let t = Date.parse(q.from.slice(0, 10)) - 86_400_000; t < Date.parse(q.to) + 86_400_000; t += 86_400_000) {
        const r = await px.bookingSlots(p, { serviceRef: q.serviceRef, date: new Date(t).toISOString().slice(0, 10) });
        for (const s of r.slots) if (s.startsAt >= q.from && s.endsAt <= q.to && !seenStart.has(s.startsAt)) { seenStart.add(s.startsAt); out.push({ startsAt: s.startsAt, endsAt: s.endsAt }); }
      }
      return out.sort((a, b) => a.startsAt.localeCompare(b.startsAt)).slice(0, 500);
    },
    async createHold(orgRef, h, caller) {
      const dur = BOOKABLE[h.serviceRef]; if (!dur) throw new DomainError("NOT_FOUND", "service");
      if (Date.parse(h.endsAt) - Date.parse(h.startsAt) !== dur * 60_000) throw new DomainError("INVALID_INPUT", `${h.serviceRef} lasts ${dur} minutes`);
      const holdId = `kx-${h.holdRef}`.slice(0, 80); // a retried request (same holdRef) answers the hold it already made
      const prior = await d.db.tenant(orgRef, async (c) => (await c.query("select data from vertical_records where org_id=$1 and kind='hold' and id=$2", [orgRef, holdId])).rows[0]?.data as Rec | undefined);
      if (prior) { if (prior.serviceRef !== h.serviceRef || prior.startsAt !== new Date(h.startsAt).toISOString()) throw new DomainError("IDEMPOTENCY_KEY_REUSED", "this holdRef was used for another slot"); return toHold(prior); }
      const p = svc(orgRef, caller.clientKey); const startsAt = new Date(h.startsAt).toISOString(); let chairId: string | undefined;
      for (const day of [startsAt.slice(0, 10), new Date(Date.parse(startsAt) - 86_400_000).toISOString().slice(0, 10)]) { chairId = (await px.bookingSlots(p, { serviceRef: h.serviceRef, date: day })).slots.find((s) => s.startsAt === startsAt)?.chairId; if (chairId) break; }
      if (!chairId) throw new DomainError("SLOT_TAKEN", "this slot was just taken; choose another");
      return toHold(await px.bookingHold(p, { holdId, serviceRef: h.serviceRef, chairId, startsAt, channel: h.channel, ...(h.patientRef ? { patientRef: h.patientRef } : {}) }, `kxv-hold:${h.holdRef}`) as Rec);
    },
    async confirmHold(orgRef, holdId, caller) {
      const r = await px.bookingConfirm(svc(orgRef, caller.clientKey), { holdId, appointmentId: `kxv-${holdId}`.slice(0, 80), dentistId: "unassigned", reason: "Booked in the Kiorly app" }, `kxv-confirm:${holdId}`);
      return toHold(r as Rec);
    },
    async releaseHold(orgRef, holdId, caller) { await px.bookingRelease(svc(orgRef, caller.clientKey), { holdId }, `kxv-release:${holdId}`); },
    async formsDue(orgRef, patientRef) {
      return d.db.tenant(orgRef, async (c) => {
        await patientDob(c, orgRef, patientRef);
        const next = (await c.query("select min(starts_at) t from appointments where org_id=$1 and patient_ref=$2 and starts_at > $3 and state in ('BOOKED','CONFIRMED')", [orgRef, patientRef, d.now()])).rows[0]?.t as Date | null;
        const latest = new Map<string, FormTemplate>();
        for (const r of (await c.query("select data from vertical_records where org_id=$1 and kind='form_template' and state='PUBLISHED'", [orgRef])).rows) { const t = r.data as FormTemplate; if ((latest.get(t.templateRef)?.version ?? 0) < t.version) latest.set(t.templateRef, t); }
        const out: FormDue[] = [];
        for (const t of [...latest.values()].sort((a, b) => a.templateRef.localeCompare(b.templateRef))) {
          const last = (await c.query("select data from vertical_records where org_id=$1 and kind='form_submission' and patient_ref=$2 and data->>'templateRef'=$3 order by created_at desc limit 1", [orgRef, patientRef, t.templateRef])).rows[0]?.data;
          if (last && Number(last.templateVersion) === t.version) continue;
          out.push({ templateRef: t.templateRef, version: t.version, kind: FORM_KIND[t.kind] ?? "INTAKE", title: t.title.en, titleAr: t.title.ar, reason: t.kind === "CONSENT" ? "CONSENT" : "BEFORE_VISIT", ...(next ? { dueBy: next.toISOString() } : {}), ...(last ? { lastSubmittedAt: last.submittedAt } : {}) });
        }
        return out;
      });
    },
    async formTemplate(orgRef, ref) {
      return d.db.tenant(orgRef, async (c) => {
        const r = (await c.query("select data from vertical_records where org_id=$1 and kind='form_template' and state='PUBLISHED' and data->>'templateRef'=$2 order by (data->>'version')::int desc limit 1", [orgRef, ref])).rows[0];
        if (!r) throw new DomainError("NOT_FOUND", "form"); const t = r.data as FormTemplate & { body?: { en: string; ar: string }; requiresLegalReview?: boolean };
        return { templateRef: t.templateRef, version: t.version, product: "DENTAL", orgRef, kind: t.kind, title: t.title, fields: t.fields, requiresSignature: !!t.requiresSignature, status: "PUBLISHED", authoredBy: "PROVIDER", ...(t.body ? { body: t.body } : {}), ...(t.requiresLegalReview !== undefined ? { requiresLegalReview: t.requiresLegalReview } : {}) };
      });
    },
    async submitForm(orgRef, ref, body, caller) {
      const t = await ports.formTemplate!(orgRef, ref, caller) as Rec; const sid = `kxv-${String(body.submissionId ?? body.idempotencyKey ?? sha256(canonicalJson(body)).slice(0, 24))}`.slice(0, 80);
      const r = await px.formSubmit(svc(orgRef, caller.clientKey), { templateId: `${ref}:v${t.version}`, submissionId: sid, patientRef: body.patientRef, answers: body.answers, ...(body.signature ? { signature: body.signature } : {}) }, `kxv-form:${sid}`);
      return { submissionId: r.id, answersSha256: r.answersSha256 };
    },
    async plans(orgRef, patientRef) {
      return d.db.tenant(orgRef, async (c) => {
        await patientDob(c, orgRef, patientRef); const prices = await priceList(c, orgRef); const w = await wordingOf(c, orgRef);
        return (await c.query("select plan from plans where org_id=$1 and patient_ref=$2 and clinical_state in ('PRESENTED','ACCEPTED','IN_PROGRESS','COMPLETED') order by created_at desc limit 50", [orgRef, patientRef])).rows.map((r) => planView(r.plan as TreatmentPlan, prices, w));
      });
    },
    /**
     * contracts 1.67.0 (KVF 1.9.0 route POST /ratings): the practice's public Kiorly rating after it changed. Ids and numbers only. Idempotent on eventId; an
     * older updatedAt is acknowledged and ignored; the latest per ratingId is kept. A new 1-2 star review (lowScoreReviewRef, an opaque Kiorly id) opens an
     * internal complaint for the practice manager. providerRef must be this practice or one of its branches.
     */
    async recordProviderRating(orgRef, r) {
      if (r.providerType !== "DENTAL") throw new DomainError("INVALID_INPUT", "this practice only takes DENTAL ratings");
      return d.db.tenant(orgRef, async (c) => {
        if (r.providerRef !== orgRef && !(await c.query("select 1 from chairs where org_id=$1 and branch_id=$2 limit 1", [orgRef, r.providerRef])).rowCount) throw new DomainError("NOT_FOUND", "provider");
        const fresh = await c.query("insert into vertical_records(org_id,kind,id,state,data) values($1,'rating_event',$2,'RECEIVED',$3) on conflict do nothing", [orgRef, r.eventId.slice(0, 120), JSON.stringify({ ratingId: r.ratingId, receivedAt: d.now() })]);
        if (!fresh.rowCount) return { recorded: false, ignored: "DUPLICATE" as const };
        const cur = (await c.query("select data from vertical_records where org_id=$1 and kind='provider_rating' and id=$2 for update", [orgRef, r.ratingId])).rows[0];
        if (cur && Date.parse(cur.data.updatedAt) >= Date.parse(r.updatedAt)) return { recorded: false, ignored: "STALE" as const };
        const data = { ratingId: r.ratingId, providerRef: r.providerRef, average: r.average, count: r.count, distribution: r.distribution, dimensions: r.dimensions, updatedAt: r.updatedAt, lastEventId: r.eventId };
        await c.query("insert into vertical_records(org_id,kind,id,state,data) values($1,'provider_rating',$2,'CURRENT',$3) on conflict (org_id,kind,id) do update set data=excluded.data, rv=vertical_records.rv+1, updated_at=now()", [orgRef, r.ratingId, JSON.stringify(data)]);
        if (r.lowScoreReviewRef) { const id = `kr-${r.lowScoreReviewRef}`.slice(0, 120); const now = d.now();
          await c.query("insert into vertical_records(org_id,kind,id,state,data) values($1,'complaint',$2,'OPEN',$3) on conflict do nothing", [orgRef, id, JSON.stringify({ ticketId: id, source: "KIORLY_REVIEW", reviewRef: r.lowScoreReviewRef, ratingId: r.ratingId, openedAt: now, ackDueAt: new Date(Date.parse(now) + 24 * 3_600_000).toISOString(), resolveDueAt: new Date(Date.parse(now) + 72 * 3_600_000).toISOString() })]); }
        await audit(c, orgRef, "kiorly-reviews", "PROVIDER_RATING_UPDATED", "provider", r.providerRef, { average: r.average, count: r.count, lowScore: !!r.lowScoreReviewRef });
        return { recorded: true };
      });
    },
    /** contracts 1.63.0 (KVF 1.6.0 route): the 0-10 score from the Kiorly review form, recorded as the visit's feedback; the same responseId replays. */
    async recordSurveyResponse(orgRef, surveyRef, r, caller) {
      const sv = await d.db.tenant(orgRef, async (c) => (await c.query("select state, data from vertical_records where org_id=$1 and kind='survey' and id=$2", [orgRef, surveyRef])).rows[0]);
      if (sv?.state === "ANSWERED" && sv.data.responseId === r.responseId) return { recorded: true, replayed: true };
      await px.surveyResponse(svc(orgRef, caller.clientKey), { surveyRef, responseId: r.responseId, nps: r.nps, ...(r.comment ? { comment: r.comment } : {}), answeredAt: new Date(r.answeredAt).toISOString() }, `kxv-survey:${r.responseId}`);
      return { recorded: true, replayed: false };
    },
    async acceptPlan(orgRef, planRef, body, caller) {
      if (!Number.isInteger(body.planVersion) || typeof body.estimateSha256 !== "string" || !/^[a-f0-9]{64}$/.test(body.estimateSha256) || typeof body.acceptedAt !== "string") throw new DomainError("INVALID_INPUT", "planVersion, estimateSha256 and acceptedAt are required");
      return accept(svc(orgRef, caller.clientKey), { planRef, planVersion: body.planVersion, estimateSha256: body.estimateSha256, acceptedAt: body.acceptedAt, ...(body.patientRef !== undefined ? { patientRef: body.patientRef } : {}) }, `kxv-accept:${planRef}:${body.planVersion}`);
    },
  };
  return { verticalRequest: (r: VerticalRequest) => handleVerticalRequest(r, ports) };
}
