import { createHmac, randomBytes } from "node:crypto";
import { DomainError, answerOffer, candidatesFor, checkAnswers, checkinToken, closeDowntime, computeKpis, diffAnswers, freeSlots, issueReferrerLink, maintenanceDue, makeInstalmentPlan, makeOffers, moveReferral, openDowntime, openReferrerLink, placeHold, publishTemplate, readCheckinToken, receiveReferral, recordMaintenance, referrerView, resolveHold, holdsToExpire, instalmentStatus, submitForm, toCsv, depositFor, checkTemplate, nextVersion } from "@kiorly/vertical-framework";
import type { BookingHold, Downtime, Equipment, FormSubmission, FormTemplate, Interval, Referral, ReferrerLink, SlotOffer, VisitFact, Capacity, WaitlistEntry } from "@kiorly/vertical-framework";
import { dataProtection, feedback, followupReminders, insuranceCore, inventoryCore, ledgerExport, makerChecker, procurement, telehealthSession } from "@kiorly/engines";
import { signSurveyToken, templateKeyFor } from "@kiorly/contracts";
import { bookAppointment, ageYearsAt, paidNet, writtenOff } from "@kiorly/dental-domain";
import type { Invoice } from "@kiorly/dental-domain";
import { clinicDay, arr, bad, ident, isoDate, num, obj, oneOf, patientDob, str } from "./core.ts";
import type { Ctx, Deps, Op, Rec } from "./core.ts";
import { vr, view } from "./vrecords.ts";
import { dentalComms } from "./comms.ts";
import { emitVertical } from "./vevents.ts";
import { periodBounds, addDays, bound, localDate } from "./clinic-time.ts";
import { siteBusy } from "./provider-site-busy.ts";

/** Wave 2 practice rows built on KVF 1.4.0 and @kiorly/engines 0.12.0 (no shared logic is re-implemented here; this file gates, persists and maps). */
const FD = ["dental.front_desk", "dental.admin"]; const BILL = ["dental.billing.manage", "dental.admin"];
/** Bookable services (marketplace service types of the manifest) with their default length. */
export const BOOKABLE: Record<string, number> = { dental_consultation: 30, dental_cleaning: 45, dental_emergency: 30, orthodontic_consultation: 30, implant_consultation: 30, pediatric_dental_visit: 30 };
export const OPEN_WEEKDAYS = [6, 0, 1, 2, 3, 4]; // Saturday to Thursday open; Friday closed by default
const hhmm = (h: number) => `${String(h % 24).padStart(2, "0")}:00`;
/** Form wording (KVF 1.10, contracts 1.69.0 form-template body: both languages, 1 to 20,000 characters each). */
const loc4000 = (v: unknown, f: string) => { const o = obj(v, f); return { en: str(o.en, `${f}.en`, 20000), ar: str(o.ar, `${f}.ar`, 20000) }; };
const loc = (v: unknown, f: string) => { const o = obj(v, f); return { en: str(o.en, `${f}.en`, 200), ar: str(o.ar, `${f}.ar`, 200) }; };
const busyOf = async (x: Ctx, chairId: string, from: string, to: string): Promise<Interval[]> => [
  ...(await x.c.query("select starts_at, ends_at, turnover_minutes from chair_bookings where org_id=$1 and chair_id=$2 and active and starts_at < $4 and ends_at > $3", [x.orgId, chairId, from, to])).rows.map((r) => ({ startsAt: (r.starts_at as Date).toISOString(), endsAt: new Date((r.ends_at as Date).getTime() + r.turnover_minutes * 60_000).toISOString() })),
  ...(await vr.list(x.c, x.orgId, "downtime", { state: "OPEN" })).filter((d) => d.data.resourceRef === chairId).map((d) => ({ startsAt: d.data.startsAt, endsAt: d.data.endsAt ?? "2999-01-01T00:00:00.000Z" })),
  // live website holds (a confirmed one already has its chair booking)
  ...(await siteBusy(x.c, x.orgId, x.now, from, to)).filter((r) => r.chairId === chairId && r.state === "HELD").map((r) => ({ startsAt: r.start, endsAt: r.end })),
];
const holdsOf = async (x: Ctx) => (await vr.list(x.c, x.orgId, "hold", { state: "HELD" })).map((r) => r.data as BookingHold);

export function practiceWcApi(d: Deps, op: Op) {
  const comms = dentalComms(d);
  const localeOf = async (x: Ctx, ref: string) => ((await x.c.query("select profile->>'locale' l from patients where org_id=$1 and patient_ref=$2", [x.orgId, ref])).rows[0]?.l === "en" ? "en" : "ar");
  // ------------------------------------------------------------------ S01 online booking: slots, holds, confirm, release, sweep
  const BOOK = ["dental.view", "dental.patient_service"];
  const slots = op({ name: "booking-slots", perm: BOOK }, async (x, i: { serviceRef: string; date: string }) => {
    if (!x.flags.has("dental.online_booking")) throw new DomainError("FEATURE_DISABLED", "dental.online_booking is off");
    const dur = BOOKABLE[i.serviceRef]; if (!dur) throw bad("unknown service"); const cfg = await x.cfg(); if (!/^\d{4}-\d{2}-\d{2}$/.test(i.date ?? "")) throw bad("date is YYYY-MM-DD");
    const rule = { serviceRef: i.serviceRef, durationMinutes: dur, timeZone: cfg.timezone, bufferMinutes: cfg.chairTurnoverMinutes, stepMinutes: 15, hours: OPEN_WEEKDAYS.map((weekday) => ({ weekday, from: hhmm(cfg.dayStartHour), to: hhmm(cfg.dayEndHour === 24 ? 0 : cfg.dayEndHour) })) };
    const { start: from, end: to } = periodBounds(i.date, i.date, cfg.timezone); const holds = await holdsOf(x); const out: (Interval & { chairId: string })[] = [];
    for (const c of (await x.c.query("select id from chairs where org_id=$1 and status='ACTIVE' order by label", [x.orgId])).rows) {
      const busy = [...await busyOf(x, c.id, from, to), ...holds.filter((h) => h.resourceRef === c.id && h.holdExpiresAt > x.now)];
      for (const s of freeSlots(rule, { from, to, now: x.now, busy })) out.push({ ...s, chairId: c.id });
    }
    return { serviceRef: i.serviceRef, durationMinutes: dur, slots: out.sort((a, b) => a.startsAt.localeCompare(b.startsAt) || a.chairId.localeCompare(b.chairId)).slice(0, 200) };
  });
  const hold = op({ name: "booking-hold", perm: ["dental.front_desk", "dental.patient_service"], write: true, flag: "dental.online_booking", entity: "booking-hold" }, async (x, i: Rec) => {
    const serviceRef = oneOf(i.serviceRef, "serviceRef", Object.keys(BOOKABLE)); const startsAt = isoDate(i.startsAt, "startsAt"); const endsAt = new Date(Date.parse(startsAt) + BOOKABLE[serviceRef]! * 60_000).toISOString(); const chairId = ident(i.chairId, "chairId");
    const price = (await x.c.query("select value from config where org_id=$1 and key='price_list' order by version desc limit 1", [x.orgId])).rows[0]?.value?.pricesMinor?.KD_EXAM_DEPOSIT;
    const policy = (await x.c.query("select value from config where org_id=$1 and key='booking_deposit' order by version desc limit 1", [x.orgId])).rows[0]?.value ?? { kind: "NONE" };
    const h = placeHold({ holdId: ident(i.holdId, "holdId"), product: "DENTAL", orgRef: x.orgId, serviceRef, resourceRef: chairId, channel: oneOf(i.channel ?? (x.p.role === "SERVICE" ? "KIORLY_APP" : "STAFF"), "channel", ["KIORLY_APP", "WEB_WIDGET", "STAFF"]), startsAt, endsAt, ...(i.patientRef ? { patientRef: ident(i.patientRef, "patientRef") } : {}),
      ...(policy.kind !== "NONE" && Number.isInteger(price) ? { depositRequiredMinor: depositFor(price, policy), currency: "EGP" } : {}), holdMinutes: i.holdMinutes ? num(i.holdMinutes, "holdMinutes") : 10 }, { now: x.now, bookings: await busyOf(x, chairId, new Date(Date.parse(startsAt) - 86_400_000).toISOString(), new Date(Date.parse(endsAt) + 86_400_000).toISOString()), holds: (await holdsOf(x)).filter((o) => o.resourceRef === chairId) });
    await emitVertical(x, "VerticalBookingHeld", { holdId: h.holdId, serviceRef: h.serviceRef, startsAt: h.startsAt, endsAt: h.endsAt, holdExpiresAt: h.holdExpiresAt, channel: h.channel, patientRef: h.patientRef, depositRequiredMinor: h.depositRequiredMinor, currency: h.currency }, h.holdId);
    return view(await vr.put(x, "hold", h.holdId, h, { state: h.state, patientRef: h.patientRef ?? null }));
  });
  const confirm = op({ name: "booking-confirm", perm: ["dental.front_desk", "dental.patient_service"], write: true, flag: "dental.online_booking", entity: "booking-hold" }, async (x, i: Rec) => {
    const r = await vr.get(x.c, x.orgId, "hold", ident(i.holdId, "holdId"), true); const h = r.data as BookingHold; const patientRef = ident(i.patientRef ?? h.patientRef, "patientRef"); await patientDob(x.c, x.orgId, patientRef);
    const apptId = ident(i.appointmentId, "appointmentId"); const done = resolveHold(h, "CONFIRMED", { now: x.now, bookingRef: apptId });
    const a = bookAppointment({ id: apptId, patientRef, chairId: h.resourceRef!, dentistId: ident(i.dentistId ?? "unassigned", "dentistId"), start: h.startsAt, end: h.endsAt, reason: str(i.reason ?? h.serviceRef.replace(/_/g, " "), "reason", 300) });
    // professional calendar: a marketplace booking is already held there by Kiorly itself, so only the practice's own channels ask
    if (i.dentistId && h.channel !== "KIORLY_APP") await d.calendarReserve?.({ orgId: x.orgId, id: apptId, dentistId: a.dentistId, start: a.start, end: a.end });
    const tail = new Date(Date.parse(h.endsAt) + (await x.cfg()).chairTurnoverMinutes * 60_000).toISOString();
    await x.c.query("insert into chair_bookings(org_id,id,chair_id,starts_at,ends_at,turnover_minutes,during) values($1,$2,$3,$4,$5,$6,tstzrange($4::timestamptz,$7::timestamptz,'[)'))", [x.orgId, apptId, h.resourceRef, h.startsAt, h.endsAt, (await x.cfg()).chairTurnoverMinutes, tail]);
    await x.c.query("insert into appointments(org_id,id,patient_ref,chair_id,dentist_id,starts_at,ends_at,state,appointment) values($1,$2,$3,$4,$5,$6,$7,$8,$9)", [x.orgId, apptId, patientRef, a.chairId, a.dentistId, a.start, a.end, a.state.state, JSON.stringify({ ...a, channel: h.channel, depositRequiredMinor: h.depositRequiredMinor ?? null })]);
    await emitVertical(x, "VerticalBookingHoldResolved", { holdId: h.holdId, outcome: "CONFIRMED", bookingRef: apptId, resolvedAt: x.now }, `${h.holdId}:CONFIRMED`);
    return view(await vr.update(x, "hold", h.holdId, done, { state: done.state }));
  });
  const release = op({ name: "booking-release", perm: ["dental.front_desk", "dental.patient_service"], write: true, entity: "booking-hold" }, async (x, i: Rec) => { const r = await vr.get(x.c, x.orgId, "hold", ident(i.holdId, "holdId"), true); const h = resolveHold(r.data as BookingHold, "RELEASED", { now: x.now }); await emitVertical(x, "VerticalBookingHoldResolved", { holdId: h.holdId, outcome: "RELEASED", resolvedAt: x.now }, `${h.holdId}:RELEASED`); return view(await vr.update(x, "hold", h.holdId, h, { state: h.state })); });
  const sweep = op({ name: "booking-expire-holds", perm: FD, write: true, entity: "booking-hold" }, async (x) => { const due = holdsToExpire(await holdsOf(x), x.now); for (const h of due) { const n = resolveHold(h, "EXPIRED", { now: x.now }); await emitVertical(x, "VerticalBookingHoldResolved", { holdId: h.holdId, outcome: "EXPIRED", resolvedAt: x.now }, `${h.holdId}:EXPIRED`); await vr.update(x, "hold", h.holdId, n, { state: n.state }); } return { id: "sweep", expired: due.length }; });

  // ------------------------------------------------------------------ S02 waitlist and backfill offers (sending goes through the hub when dental.comms_via_hub is on; here offers are recorded)
  const waitJoin = op({ name: "waitlist-join", perm: FD, write: true, flag: "dental.waitlist", entity: "waitlist" }, async (x, i: Rec) => {
    const e: WaitlistEntry = { entryId: ident(i.entryId, "entryId"), patientRef: ident(i.patientRef, "patientRef"), serviceRef: oneOf(i.serviceRef, "serviceRef", Object.keys(BOOKABLE)), ...(i.chairId ? { resourceRef: ident(i.chairId, "chairId") } : {}), priority: oneOf(i.priority ?? "ROUTINE", "priority", ["URGENT", "SOON", "ROUTINE"]), joinedAt: x.now, state: "WAITING", contactConsent: false, ...(i.latest ? { latest: isoDate(i.latest, "latest") } : {}) };
    await patientDob(x.c, x.orgId, e.patientRef); e.contactConsent = (await x.c.query("select (profile->>'messagingOptIn')::boolean ok from patients where org_id=$1 and patient_ref=$2", [x.orgId, e.patientRef])).rows[0]?.ok === true; return view(await vr.put(x, "waitlist", e.entryId, e, { state: "WAITING", patientRef: e.patientRef }));
  });
  const waitOffer = op({ name: "waitlist-offer", perm: FD, write: true, flag: "dental.waitlist", entity: "waitlist" }, async (x, i: Rec) => {
    const slot = { startsAt: isoDate(i.startsAt, "startsAt"), endsAt: isoDate(i.endsAt, "endsAt"), serviceRef: oneOf(i.serviceRef, "serviceRef", Object.keys(BOOKABLE)), ...(i.chairId ? { resourceRef: ident(i.chairId, "chairId") } : {}), weekday: new Date(await clinicDay(x, isoDate(i.startsAt, "startsAt"))).getUTCDay() };
    const entries = (await vr.list(x.c, x.orgId, "waitlist", { state: "WAITING" })).map((r) => r.data as WaitlistEntry);
    const optIn = new Set((await x.c.query("select patient_ref from patients where org_id=$1 and (profile->>'messagingOptIn')::boolean", [x.orgId])).rows.map((r) => r.patient_ref));
    const c = candidatesFor(entries.map((e) => ({ ...e, contactConsent: optIn.has(e.patientRef) })), slot);
    const slotRef = ident(i.slotRef, "slotRef"); let n = 0; const offers = makeOffers({ ...slot, slotRef }, c.message.filter((e) => optIn.has(e.patientRef)), { now: x.now, newId: () => `${slotRef}-${++n}`, fanOut: Number(i.fanOut ?? 3) });
    await vr.put(x, "slot_offer", slotRef, { slot: { ...slot, slotRef }, offers }, { state: "OPEN" });
    const messages = []; for (const o of offers) { const e = entries.find((q) => q.entryId === o.entryId)!; messages.push({ offerId: o.offerId, ...(await comms.hubMessage(x.c, x.orgId, { purpose: "WAITLIST_OFFER", patientRef: e.patientRef, key: `waitlist:${o.offerId}`, at: slot.startsAt, locale: await localeOf(x, e.patientRef) })) }); }
    return { id: slotRef, offers, messages, phoneOnly: [...c.phoneOnly, ...c.message.filter((e) => !optIn.has(e.patientRef))].map((e) => e.entryId), sent: messages.some((m) => m.queued === "PRIMARY"), note: "Offers are recorded; each is queued to the MessagingHub per dental.comms_via_hub (shadow: dry run; primary with dental.messaging: sent by the hub)." };
  });
  const waitAnswer = op({ name: "waitlist-answer", perm: ["dental.front_desk", "dental.patient_service"], write: true, flag: "dental.waitlist", entity: "waitlist" }, async (x, i: Rec) => {
    const r = await vr.get(x.c, x.orgId, "slot_offer", ident(i.slotRef, "slotRef"), true); const out = answerOffer(r.data.offers as SlotOffer[], ident(i.offerId, "offerId"), oneOf(i.answer, "answer", ["ACCEPT", "DECLINE"]), x.now);
    await vr.update(x, "slot_offer", r.id, { ...r.data, offers: out.offers }, { state: out.result === "ACCEPTED" ? "TAKEN" : r.state }); return { id: r.id, result: out.result };
  });
  const waitList = op({ name: "waitlist-list", perm: ["dental.view"] }, async (x) => ({ entries: (await vr.list(x.c, x.orgId, "waitlist")).map(view) }));

  // ------------------------------------------------------------------ S03 digital forms (KVF forms): intake, medical history, questionnaire; legal review before a signed form is published
  const FORMS = { perm: ["dental.consent.manage", "dental.admin"], write: true as const, flag: "dental.digital_forms", entity: "form" };
  const formCreate = op({ name: "form-template-create", ...FORMS }, async (x, i: Rec) => {
    const t: FormTemplate = { templateRef: ident(i.templateRef, "templateRef"), version: 1, product: "DENTAL", orgRef: x.orgId, kind: oneOf(i.kind, "kind", ["INTAKE", "CONSENT", "QUESTIONNAIRE", "MEDICAL_HISTORY"]), title: loc(i.title, "title"), fields: arr(i.fields, "fields"), requiresSignature: i.requiresSignature === true, status: "DRAFT", authoredBy: "PROVIDER", ...(i.body !== undefined ? { body: loc4000(i.body, "body") } : {}), ...(i.requiresLegalReview !== undefined ? { requiresLegalReview: i.requiresLegalReview === true } : {}) };
    checkTemplate(t); return view(await vr.put(x, "form_template", `${t.templateRef}:v1`, t, { state: "DRAFT" }));
  });
  const formPublish = op({ name: "form-template-publish", ...FORMS }, async (x, i: Rec) => { const id = ident(i.templateId, "templateId"); const r = await vr.get(x.c, x.orgId, "form_template", id, true); const t = publishTemplate(r.data as FormTemplate, { by: x.p.userId, at: x.now, ...(i.legalReviewRef ? { legalReviewRef: str(i.legalReviewRef, "legalReviewRef", 120) } : {}) }); return view(await vr.update(x, "form_template", id, t, { state: "PUBLISHED", expectedRev: i.expectedRev })); });
  const formRevise = op({ name: "form-template-revise", ...FORMS }, async (x, i: Rec) => { const r = await vr.get(x.c, x.orgId, "form_template", ident(i.templateId, "templateId")); const n = nextVersion(r.data as FormTemplate, { ...(i.fields ? { fields: arr(i.fields, "fields") } : {}), ...(i.title ? { title: loc(i.title, "title") } : {}) }); return view(await vr.put(x, "form_template", `${n.templateRef}:v${n.version}`, n, { state: "DRAFT" })); });
  const formList = op({ name: "form-template-list", perm: ["dental.view", "dental.patient_service"] }, async (x) => ({ templates: (await vr.list(x.c, x.orgId, "form_template")).map(view) }));
  const formSubmit = op({ name: "form-submit", perm: ["dental.front_desk", "dental.chart", "dental.patient_service"], write: true, flag: "dental.digital_forms", entity: "form" }, async (x, i: Rec) => {
    const t = (await vr.get(x.c, x.orgId, "form_template", ident(i.templateId, "templateId"))).data as FormTemplate; const patientRef = ident(i.patientRef, "patientRef"); const dob = await patientDob(x.c, x.orgId, patientRef);
    if (x.p.role === "SERVICE" && x.p.via !== "KIORLY_VERTICAL" && !(await x.c.query("select 1 from patient_links where org_id=$1 and patient_ref=$2 and kiorly_user_ref=$3 and revoked_at is null", [x.orgId, patientRef, ident(i.kiorlyUserRef, "kiorlyUserRef")])).rowCount) throw new DomainError("NOT_LINKED", "not linked");
    const prev = (await x.c.query("select data from vertical_records where org_id=$1 and kind='form_submission' and patient_ref=$2 and data->>'templateRef'=$3 order by created_at desc limit 1", [x.orgId, patientRef, t.templateRef])).rows[0]?.data as FormSubmission | undefined;
    const s = submitForm(t, { submissionId: ident(i.submissionId, "submissionId"), patientRef, channel: x.p.role === "SERVICE" ? "PATIENT_APP" : oneOf(i.channel ?? "STAFF", "channel", ["STAFF", "KIOSK"]), answers: checkAnswers(t, obj(i.answers, "answers")), at: x.now, patientIsMinor: ageYearsAt(dob, await clinicDay(x)) < (await x.cfg()).minorAgeYears, ...(prev ? { previous: prev } : {}), ...(i.signature ? { signature: { by: oneOf(i.signature.by ?? "PATIENT", "signature.by", ["PATIENT", "GUARDIAN"]), signerName: str(i.signature.signerName, "signerName", 120), data: str(i.signature.data, "signature.data", 200_000), ...(i.signature.guardianRef ? { guardianRef: ident(i.signature.guardianRef, "guardianRef") } : {}) } } : {}) });
    await vr.put(x, "form_submission", s.submissionId, s, { patientRef, state: "SUBMITTED" });
    await emitVertical(x, "FormSubmitted", { submissionId: s.submissionId, templateRef: s.templateRef, templateVersion: s.templateVersion, kind: t.kind, channel: s.channel, patientRef, answersSha256: s.answersSha256, submittedAt: s.submittedAt }, s.submissionId); return { id: s.submissionId, answersSha256: s.answersSha256, changes: diffAnswers(prev?.answers, s.answers) };
  });
  const formHistory = op({ name: "form-history", perm: ["dental.view"], audit: true, entity: "form" }, async (x, i: { patientRef: string }) => ({ submissions: (await vr.list(x.c, x.orgId, "form_submission", { patientRef: i.patientRef })).map(view).reverse() }));

  // ------------------------------------------------------------------ S05 instalments on an issued invoice (records only, nothing charged)
  const instalPlan = op({ name: "instalment-plan", perm: BILL, write: true, flag: "dental.instalments", entity: "invoice" }, async (x, i: Rec) => {
    const inv = (await x.c.query("select invoice from invoices where org_id=$1 and id=$2 and status='ISSUED'", [x.orgId, ident(i.invoiceId, "invoiceId")])).rows[0]?.invoice as Invoice | undefined; if (!inv) throw new DomainError("NOT_FOUND", "issued invoice");
    const total = inv.lines.reduce((a, l) => a + l.qty * l.unitMinor - l.discountMinor, 0);
    const p = makeInstalmentPlan({ planRef: `ip-${inv.id}`, invoiceRef: inv.id, currency: inv.currency, totalMinor: total, ...(i.depositMinor ? { depositMinor: num(i.depositMinor, "depositMinor") } : {}), count: num(i.count, "count"), frequency: oneOf(i.frequency ?? "MONTHLY", "frequency", ["WEEKLY", "MONTHLY"]), firstDueDate: str(i.firstDueDate, "firstDueDate", 10), graceDays: Number(i.graceDays ?? 3) });
    return view(await vr.put(x, "instalment_plan", inv.id, p, { patientRef: inv.patientRef, state: "ACTIVE" }));
  });
  const instalStatus = op({ name: "instalment-status", perm: ["dental.billing.view"] }, async (x, i: { invoiceId: string }) => {
    const p = await vr.get(x.c, x.orgId, "instalment_plan", i.invoiceId); const inv = (await x.c.query("select invoice from invoices where org_id=$1 and id=$2", [x.orgId, i.invoiceId])).rows[0].invoice as Invoice;
    const paid = paidNet(inv) + writtenOff(inv); // a written-off amount is no longer owed on the schedule
    return { invoiceId: i.invoiceId, ...instalmentStatus(p.data, paid, await clinicDay(x)), note: "A schedule only: nothing is charged automatically." };
  });

  // ------------------------------------------------------------------ S06 insurance (engines insuranceCore): eligibility MANUAL or MOCK, pre-authorisation, patient share
  const INS = { perm: BILL, write: true as const, flag: "dental.insurance_claims", entity: "insurance" };
  const eligibility = op({ name: "insurance-eligibility", ...INS }, async (x, i: Rec) => {
    const patientRef = ident(i.patientRef, "patientRef"); const cov = (await x.c.query("select * from coverage where org_id=$1 and patient_ref=$2 and payer_id=$3", [x.orgId, patientRef, ident(i.payerId, "payerId")])).rows[0]; if (!cov) throw new DomainError("COVERAGE_REQUIRED", "record the coverage first");
    const mode = oneOf(i.mode ?? "MANUAL", "mode", ["MANUAL", "MOCK"]);
    const rec = insuranceCore.recordEligibility({ checkId: ident(i.checkId, "checkId"), product: "DENTAL", orgRef: x.orgId, patientRef, payer: { payerRef: cov.payer_id, mode }, checkedAt: x.now, ...(mode === "MANUAL" ? { manual: { status: oneOf(i.status, "status", [...insuranceCore.ELIGIBILITY_STATUSES]), ...(i.coveragePercent !== undefined ? { coveragePercent: num(i.coveragePercent, "coveragePercent") } : {}), ...(i.copayMinor !== undefined ? { copayMinor: num(i.copayMinor, "copayMinor") } : {}) } } : {}) });
    return view(await vr.put(x, "eligibility", rec.checkId, { ...rec, memberRef: undefined }, { patientRef, state: rec.status }));
  });
  const share = op({ name: "insurance-share", perm: ["dental.billing.view"] }, async (_x, i: Rec) => insuranceCore.splitShare({ amountMinor: num(i.amountMinor, "amountMinor"), coverageBps: num(i.coverageBps, "coverageBps"), ...(i.copayMinor !== undefined ? { copayMinor: num(i.copayMinor, "copayMinor") } : {}), ...(i.remainingLimitMinor !== undefined ? { remainingLimitMinor: num(i.remainingLimitMinor, "remainingLimitMinor") } : {}), excluded: i.excluded === true }));
  const preauth = op({ name: "insurance-preauth", ...INS }, async (x, i: Rec) => {
    const id = ident(i.preauthId, "preauthId"); const ex = await vr.find(x.c, x.orgId, "preauth", id);
    if (!ex) {
      const items: insuranceCore.InsuranceItem[] = arr<Rec>(i.items, "items").map((t, n) => ({ serviceRef: ident(t.serviceRef, `items[${n}].serviceRef`), codeSystem: "CDT", ...(t.code ? { code: str(t.code, "code", 20) } : {}), quantity: num(t.quantity ?? 1, "quantity"), amountMinor: num(t.amountMinor, "amountMinor") }));
      const patientRef = ident(i.patientRef, "patientRef"); await patientDob(x.c, x.orgId, patientRef);
      const p = insuranceCore.newPreauth({ preauthId: id, product: "DENTAL", orgRef: x.orgId, patientRef, payer: { payerRef: ident(i.payerId, "payerId"), mode: oneOf(i.mode ?? "MANUAL", "mode", ["MANUAL", "MOCK"]) }, items, currency: "EGP", updatedAt: x.now });
      await emitVertical(x, "InsuranceClaimStateChanged", { claimId: id, payerRef: p.payer.payerRef, payerMode: p.payer.mode, stage: "PREAUTHORISATION", status: p.status, amountMinor: p.items.reduce((a, t) => a + t.amountMinor, 0), currency: p.currency, patientRef, changedAt: x.now }, `${id}:${p.status}`);
      return view(await vr.put(x, "preauth", id, p, { patientRef, state: p.status }));
    }
    const p = insuranceCore.movePreauth(ex.data as insuranceCore.Preauthorisation, oneOf(i.to, "to", [...insuranceCore.PREAUTH_STATUSES]), x.now, { byRef: x.p.userId, ...(i.payerReference ? { payerReference: str(i.payerReference, "payerReference", 80) } : {}), ...(i.approvedMinor ? { approvedMinor: arr<number>(i.approvedMinor, "approvedMinor") } : {}) });
    if (p.status !== "EXPIRED") await emitVertical(x, "InsuranceClaimStateChanged", { claimId: id, payerRef: p.payer.payerRef, payerMode: p.payer.mode, stage: "PREAUTHORISATION", status: p.status, currency: p.currency, patientRef: p.patientRef, changedAt: x.now, ...(i.approvedMinor ? { approvedMinor: (p.items as insuranceCore.InsuranceItem[]).reduce((a, t) => a + (t.approvedMinor ?? 0), 0) } : {}) }, `${id}:${p.status}:${x.key}`);
    return view(await vr.update(x, "preauth", id, p, { state: p.status }));
  });

  // ------------------------------------------------------------------ S07 recall due list and reminder plan (engines followupReminders); sending is the hub's job
  async function recallPlan(x: Ctx) {
    const tz = (await x.cfg()).timezone; const today = localDate(x.now, tz); const rule: followupReminders.FollowupRule = { id: "dental-checkup", vertical: "DENTAL", kind: "PERIODIC", label: "Check-up", intervalMonths: 6, leadDays: 14, graceDays: 14, lapseDays: 90, maxAttempts: 3, attemptSpacingDays: 7, purpose: "RECALL_REMINDER", templateKey: templateKeyFor("kiorly-dental", "RECALL_REMINDER") ?? "RECALL_REMINDER", channels: ["WHATSAPP", "SMS"] };
    const subs = (await x.c.query("select p.patient_ref, p.profile, (select max(starts_at) from appointments a where a.org_id=p.org_id and a.patient_ref=p.patient_ref and a.state='COMPLETED') last, (select min(starts_at) from appointments a where a.org_id=p.org_id and a.patient_ref=p.patient_ref and a.state in ('BOOKED','CONFIRMED') and a.starts_at > now()) nxt from patients p where p.org_id=$1", [x.orgId])).rows
      .filter((r) => r.last).map((r) => ({ subjectRef: r.patient_ref, orgRef: x.orgId, locale: r.profile?.locale ?? "ar", anchors: { lastVisitOn: localDate((r.last as Date).toISOString(), tz), ...(r.nxt ? { nextBookingOn: localDate((r.nxt as Date).toISOString(), tz) } : {}) }, channels: { SMS: { consent: r.profile?.messagingOptIn === true, optedOut: false }, WHATSAPP: { consent: r.profile?.messagingOptIn === true, optedOut: false } } }));
    const due = followupReminders.dueList([rule], subs, x.orgId, today); const plan = followupReminders.planReminders([rule], subs, due, [], today);
    return { today, due, plan };
  }
  const followups = op({ name: "followup-due", perm: ["dental.front_desk", "dental.admin"] }, async (x) => ({ ...(await recallPlan(x)), sent: false, note: "A plan only: queue it with POST /v1/followups/queue; the MessagingHub sends per dental.comms_via_hub." }));
  /** S07: queue today's planned recall reminders to the MessagingHub (each once: the plan's own idempotency key). */
  const followupQueue = op({ name: "followup-queue", perm: ["dental.front_desk", "dental.admin"], write: true, flag: "dental.followup_reminders", entity: "recall" }, async (x) => {
    const { plan } = await recallPlan(x); const out = [];
    for (const r of plan.send) out.push({ subjectRef: r.recipient.ref, ...(await comms.hubMessage(x.c, x.orgId, { purpose: "RECALL_REMINDER", patientRef: r.recipient.ref, key: `recall:${r.idempotencyKey}`, locale: r.locale ?? "ar" })) });
    return { id: x.key, planned: plan.send.length, skipped: plan.skipped.length, queued: out.filter((m) => m.queued).length, messages: out };
  });
  /** S08: invite a completed visit's patient to the post-visit survey through the MessagingHub (once per visit). */
  const feedbackInvite = op({ name: "feedback-invite", perm: ["dental.front_desk", "dental.admin"], write: true, flag: "dental.feedback", entity: "feedback" }, async (x, i: Rec) => {
    const a = (await x.c.query("select id, patient_ref, state from appointments where org_id=$1 and id=$2", [x.orgId, ident(i.appointmentId, "appointmentId")])).rows[0]; if (!a) throw new DomainError("NOT_FOUND", "appointment");
    if (a.state !== "COMPLETED") throw new DomainError("INVALID_TRANSITION", "only a completed visit is invited to give feedback");
    const locale = await localeOf(x, a.patient_ref); let link: string | undefined; let surveyRef: string | undefined;
    if (d.surveySigning) { // contracts 1.63.0: one opaque survey per visit; the Kiorly page (the unified review form) opens it and sends the 0-10 score back
      const prior = (await x.c.query("select id, data from vertical_records where org_id=$1 and kind='survey' and data->>'appointmentId'=$2", [x.orgId, a.id])).rows[0];
      const expiresAt = prior?.data.expiresAt ?? new Date(Date.parse(x.now) + 14 * 86_400_000).toISOString(); surveyRef = prior?.id ?? `sv-${randomBytes(9).toString("base64url")}`;
      if (!prior) await vr.put(x, "survey", surveyRef!, { appointmentId: a.id, expiresAt, issuedAt: x.now }, { patientRef: a.patient_ref, state: "OPEN" });
      // contracts 1.68.0: Arabic names fit (512 characters) and orgName is optional; if a name still does not fit, sign without it (Kiorly shows the listing
      // name), and if signing fails for any other reason send the invitation without a link rather than fail the request
      const claims = { product: "DENTAL" as const, clientKey: d.surveySigning.clientKey, orgRef: x.orgId, surveyRef: surveyRef!, expiresAt, locale: locale as "ar" | "en" };
      try { link = signSurveyToken(d.surveySigning.secret, { ...claims, orgName: String(x.org.name ?? x.orgId).trim().slice(0, 60) }); }
      catch { try { link = signSurveyToken(d.surveySigning.secret, claims as Parameters<typeof signSurveyToken>[1]); } catch { link = undefined; } }
    }
    return { id: a.id, ...(surveyRef ? { surveyRef } : {}), ...(await comms.hubMessage(x.c, x.orgId, { purpose: "REVIEW_INVITATION", patientRef: a.patient_ref, key: `review:${a.id}`, locale, ...(link ? { link, deepLink: { kind: "SURVEY" } } : {}) })) };
  });
  /**
   * contracts 1.63.0 POST /vertical/v1/surveys/{surveyRef}/responses: the answer a patient gave on the Kiorly review form (0-10 score, optional comment). One
   * answer per survey: the same responseId replays, another one is ALREADY_ANSWERED. Recorded as the visit's feedback (a low score opens a complaint).
   */
  const surveyResponse = op({ name: "survey-response", perm: ["dental.patient_service"], write: true, flag: "dental.feedback", entity: "feedback" }, async (x, i: Rec) => {
    const sv = await vr.find(x.c, x.orgId, "survey", ident(i.surveyRef, "surveyRef")); if (!sv) throw new DomainError("NOT_FOUND", "survey");
    if (sv.state === "ANSWERED") { if (sv.data.responseId === i.responseId) return { surveyRef: sv.id, recorded: true, replay: true }; throw new DomainError("ALREADY_ANSWERED", "this survey already has an answer"); }
    const s: feedback.Survey = { ...SURVEY, orgRef: x.orgId };
    const r: feedback.SurveyResponse = { responseId: `kx-${i.responseId}`.slice(0, 80), surveyId: "dental-visit", surveyVersion: 1, orgRef: x.orgId, visitRef: sv.data.appointmentId, subjectRef: sv.patient_ref, answers: { nps: i.nps, ...(i.comment ? { comment: i.comment } : {}) }, submittedAt: i.answeredAt };
    const low = await recordFeedback(x, s, r, "KIORLY_SURVEY");
    await vr.update(x, "survey", sv.id, { ...sv.data, responseId: i.responseId, answeredAt: i.answeredAt }, { state: "ANSWERED" });
    return { surveyRef: sv.id, recorded: true, lowScore: low };
  });

  // ------------------------------------------------------------------ S08 feedback (engines feedback): survey, NPS, low score opens a complaint
  const SURVEY: Omit<feedback.Survey, "orgRef"> = { surveyId: "dental-visit", version: 1, questions: [{ id: "nps", kind: "NPS", required: true, label: { en: "How likely are you to recommend us?", ar: "ما مدى احتمال أن توصي بنا؟" } }, { id: "comment", kind: "TEXT", required: false, label: { en: "Anything we should improve?", ar: "هل هناك ما نحسّنه؟" } }], lowScore: { nps: 6 } };
  /** Staff-side feedback only: patients rate through the one Kiorly review form (ADR-108), whose 0-10 score arrives as a survey response. */
  const fbSubmit = op({ name: "feedback-submit", perm: ["dental.front_desk"], write: true, flag: "dental.feedback", entity: "feedback" }, async (x, i: Rec) => {
    const s: feedback.Survey = { ...SURVEY, orgRef: x.orgId }; const r: feedback.SurveyResponse = { responseId: ident(i.responseId, "responseId"), surveyId: "dental-visit", surveyVersion: 1, orgRef: x.orgId, visitRef: ident(i.appointmentId, "appointmentId"), subjectRef: ident(i.patientRef, "patientRef"), answers: obj(i.answers, "answers") as feedback.SurveyResponse["answers"], submittedAt: x.now };
    return { id: r.responseId, lowScore: await recordFeedback(x, s, r, "STAFF") };
  });
  /** One answer per visit, checked by the engines feedback rules; a low score opens a complaint with acknowledge and resolve due times. */
  async function recordFeedback(x: Ctx, s: feedback.Survey, r: feedback.SurveyResponse, source: "STAFF" | "KIORLY_SURVEY"): Promise<boolean> {
    const issues = feedback.validateResponse(s, r); if (issues.length) throw new DomainError("FEEDBACK_INVALID", issues.join("; "));
    if ((await x.c.query("select 1 from vertical_records where org_id=$1 and kind='feedback' and data->>'visitRef'=$2", [x.orgId, r.visitRef])).rowCount) throw new DomainError(source === "STAFF" ? "DUPLICATE" : "ALREADY_ANSWERED", "this visit already has feedback");
    const low = feedback.isLowScore(s, r); await vr.put(x, "feedback", r.responseId, { ...r, source }, { patientRef: r.subjectRef, state: low ? "LOW" : "OK" });
    if (low) await vr.put(x, "complaint", `c-${r.responseId}`, { ticketId: `c-${r.responseId}`, visitRef: r.visitRef, source: "LOW_SCORE", openedAt: x.now, ackDueAt: new Date(Date.parse(x.now) + 24 * 3_600_000).toISOString(), resolveDueAt: new Date(Date.parse(x.now) + 72 * 3_600_000).toISOString() }, { patientRef: r.subjectRef, state: "OPEN" });
    return low;
  }
  const fbSummary = op({ name: "feedback-summary", perm: ["dental.admin"] }, async (x) => { const rs = await vr.all(x.c, x.orgId, "feedback"); const scores = rs.map((r) => r.data.answers.nps).filter((n) => Number.isInteger(n)); return { kiorlyRatings: (await vr.list(x.c, x.orgId, "provider_rating")).map((r) => ({ ratingId: r.id, providerRef: r.data.providerRef, average: r.data.average, count: r.data.count, distribution: r.data.distribution, dimensions: r.data.dimensions, updatedAt: r.data.updatedAt })), responses: rs.length, nps: scores.length ? feedback.nps(scores) : null, complaints: (await vr.list(x.c, x.orgId, "complaint")).map(view) }; });
  const complaintMove = op({ name: "complaint-move", perm: ["dental.admin"], write: true, flag: "dental.feedback", entity: "complaint" }, async (x, i: Rec) => { const r = await vr.get(x.c, x.orgId, "complaint", ident(i.ticketId, "ticketId"), true); const to = oneOf(i.to, "to", ["ACKNOWLEDGED", "RESOLVED", "OPEN"]); return view(await vr.update(x, "complaint", r.id, { ...r.data, history: [...(r.data.history ?? []), { to, at: x.now, by: x.p.userId, note: i.note ? str(i.note, "note", 300) : undefined }] }, { state: to })); });

  // ------------------------------------------------------------------ S09 KPIs (KVF reporting) by branch, dentist or chair, with denominators; CSV
  const kpis = op({ name: "analytics-kpis", perm: ["dental.admin", "dental.billing.view"] }, async (x, i: { from?: string; to?: string; by?: string; csv?: boolean }) => {
    const cfg = await x.cfg(); const tz = cfg.timezone;
    const from = bound(i.from ?? addDays(localDate(x.now, tz), -30), tz, "start"), to = bound(i.to ?? localDate(x.now, tz), tz, "end");
    const appts = (await x.c.query("select a.*, c.branch_id from appointments a join chairs c on c.org_id=a.org_id and c.id=a.chair_id where a.org_id=$1 and a.starts_at >= $2 and a.starts_at < $3", [x.orgId, from, to])).rows;
    const facts: VisitFact[] = appts.filter((a) => ["BOOKED", "CONFIRMED", "CHECKED_IN", "IN_CHAIR", "COMPLETED", "NO_SHOW", "CANCELLED"].includes(a.state)).map((a) => ({ branchRef: a.branch_id, providerRef: a.dentist_id, resourceRef: a.chair_id, day: localDate((a.starts_at as Date).toISOString(), tz), state: a.state === "COMPLETED" ? "COMPLETED" : a.state === "NO_SHOW" ? "NO_SHOW" : a.state === "CANCELLED" ? "CANCELLED" : "BOOKED", bookedMinutes: Math.round(((a.ends_at as Date).getTime() - (a.starts_at as Date).getTime()) / 60_000) }));
    const chairs = (await x.c.query("select id, branch_id from chairs where org_id=$1 and status='ACTIVE'", [x.orgId])).rows; const days = [...new Set(facts.map((f) => f.day))];
    const capacity = days.flatMap((day) => chairs.map((c) => ({ branchRef: c.branch_id, resourceRef: c.id, day, openMinutes: (cfg.dayEndHour - cfg.dayStartHour) * 60 }))) as Capacity[];
    const by = oneOf(i.by ?? "all", "by", ["all", "branchRef", "providerRef", "resourceRef", "day"]); const values = computeKpis(facts, capacity, by);
    return i.csv ? { filename: "dental-kpis.csv", csv: toCsv(["kpi", "group", "numerator", "denominator", "value"], values.map((v) => [v.id, v.group, v.numerator, v.denominator, v.value])) } : { from, to, by, kpis: values };
  });

  // ------------------------------------------------------------------ S10 inventory (engines inventoryCore), event-sourced per organisation: every command is stored and replayed
  async function inventory(x: Ctx) {
    const inv = new inventoryCore.Inventory(); const cmds = (await x.c.query("select data from vertical_records where org_id=$1 and kind='inventory_cmd' order by created_at, id", [x.orgId])).rows.map((r) => r.data);
    for (const c of cmds) { const a = c.args; if (c.cmd === "define") inv.defineItem(a); else if (c.cmd === "receive") inv.receive(a); else if (c.cmd === "consume") inv.consume(a); else if (c.cmd === "adjust") inv.adjust(a); else if (c.cmd === "state") inv.setLotState(a.orgRef, a.lotId, a.state); else if (c.cmd === "kit") inv.consumeKit(a.kit, a.c); }
    return inv;
  }
  const invCmd = (name: string, cmd: string, build: (x: Ctx, i: Rec, today: string) => Rec) => op({ name, perm: ["dental.admin", "dental.assist", "dental.sterilization.manage"], write: true, flag: "dental.inventory", entity: "inventory" }, async (x, i: Rec) => {
    await x.c.query("select pg_advisory_xact_lock(hashtext($1))", [`inventory:${x.orgId}`]); const inv = await inventory(x); const args = build(x, i, await clinicDay(x));
    try { if (cmd === "define") inv.defineItem(args as inventoryCore.StockItem); else if (cmd === "receive") inv.receive(args as Parameters<inventoryCore.Inventory["receive"]>[0]); else if (cmd === "consume") inv.consume(args as Parameters<inventoryCore.Inventory["consume"]>[0]); else if (cmd === "adjust") inv.adjust(args as Parameters<inventoryCore.Inventory["adjust"]>[0]); else if (cmd === "state") inv.setLotState(x.orgId, args.lotId, args.state); }
    catch (e) { if (e instanceof inventoryCore.InventoryError) throw new DomainError(e.code, e.message); throw e; }
    await vr.put(x, "inventory_cmd", `${Date.now().toString(36)}-${x.key}`.slice(0, 80), { cmd, args }); return { id: x.key, ok: true };
  });
  const invDefine = invCmd("inventory-define", "define", (x, i) => ({ sku: ident(i.sku, "sku"), orgRef: x.orgId, name: str(i.name, "name", 120), unit: str(i.unit ?? "unit", "unit", 20), tracksLots: i.tracksLots !== false, tracksExpiry: i.tracksExpiry !== false, min: num(i.min ?? 0, "min"), max: num(i.max ?? 0, "max"), ...(i.supplierRef ? { supplierRef: str(i.supplierRef, "supplierRef", 80) } : {}) }));
  const invReceive = invCmd("inventory-receive", "receive", (x, i) => ({ orgRef: x.orgId, sku: ident(i.sku, "sku"), locationRef: ident(i.locationRef ?? "main", "locationRef"), qty: num(i.qty, "qty"), ...(i.lotNo ? { lotNo: str(i.lotNo, "lotNo", 40) } : {}), ...(i.expiresOn ? { expiresOn: str(i.expiresOn, "expiresOn", 10) } : {}), at: x.now, byRef: x.p.userId, idempotencyKey: x.key, lotId: ident(i.lotId, "lotId") }));
  const invConsume = invCmd("inventory-consume", "consume", (x, i, today) => ({ orgRef: x.orgId, sku: ident(i.sku, "sku"), locationRef: ident(i.locationRef ?? "main", "locationRef"), qty: num(i.qty, "qty"), on: today, at: x.now, byRef: x.p.userId, idempotencyKey: x.key, ...(i.procedureRef ? { procedureRef: str(i.procedureRef, "procedureRef", 40) } : {}) }));
  const invAdjust = invCmd("inventory-adjust", "adjust", (x, i) => ({ orgRef: x.orgId, lotId: ident(i.lotId, "lotId"), delta: num(i.delta, "delta"), reason: str(i.reason, "reason", 200), at: x.now, byRef: x.p.userId, idempotencyKey: x.key }));
  // ------------------------------------------------------------------ E27 purchase orders from the reorder list (engines procurement + makerChecker)
  /** The PO in the engine's shape plus Dental's supplier; amounts integer minor units. Open = DRAFT or APPROVED (not yet received). */
  const poView = (r: Rec) => { const po = r.data as procurement.PO & { supplierRef: string }; return { id: r.id, rev: r.rv, state: po.state, supplierRef: po.supplierRef, requester: po.requester, approvals: po.approvals, lines: po.lines, totalMinor: procurement.total(po.lines), requiredApprovals: procurement.required(po), ...(r.data.match ? { match: r.data.match } : {}) }; };
  const poFromReorder = op({ name: "purchase-order-draft", perm: ["dental.admin"], write: true, flag: "dental.inventory", entity: "purchase-order" }, async (x, i: Rec) => {
    const id = ident(i.poId, "poId"); const supplierRef = str(i.supplierRef, "supplierRef", 80); const prices = obj(i.prices, "prices");
    for (const v of Object.values(prices)) if (!Number.isSafeInteger(v) || (v as number) < 0) throw bad("prices are whole minor units (0 or more)");
    const inv = await inventory(x); const due = inv.reorderSuggestions(x.orgId, await clinicDay(x)).filter((r) => r.qty > 0);
    if (!due.length) throw new DomainError("NOTHING_TO_ORDER", "nothing is below its reorder level");
    const missing = due.filter((r) => prices[r.sku] === undefined).map((r) => r.sku); if (missing.length) throw new DomainError("PRICE_MISSING", `a unit price is needed for ${missing.join(", ")}`);
    const open = (await x.c.query("select data from vertical_records where org_id=$1 and kind='purchase_order' and state in ('DRAFT','APPROVED')", [x.orgId])).rows.flatMap((r) => (r.data.lines as procurement.Line[]).map((l) => l.sku));
    const dup = due.filter((r) => open.includes(r.sku)).map((r) => r.sku); if (dup.length) throw new DomainError("ALREADY_ON_ORDER", `already on an open purchase order: ${dup.join(", ")}`);
    const po: procurement.PO & { supplierRef: string } = { id, tenantId: x.orgId, requester: x.p.userId, lines: due.map((r) => ({ sku: r.sku, qty: r.qty, unitMinor: prices[r.sku] as number })), approvals: [], state: "DRAFT", supplierRef };
    procurement.total(po.lines); // the engine refuses a malformed line (quantity or price)
    return poView(await vr.put(x, "purchase_order", id, po, { state: "DRAFT" }));
  });
  /** Maker-checker (engines makerChecker): a qualified manager other than the requester; the engine's value tiers decide how many approvals are needed. */
  const poApprove = op({ name: "purchase-order-approve", perm: ["dental.admin"], write: true, flag: "dental.inventory", entity: "purchase-order" }, async (x, i: Rec) => {
    const r = await vr.get(x.c, x.orgId, "purchase_order", ident(i.poId, "poId"), true); const po = r.data as procurement.PO & { supplierRef: string };
    const v = makerChecker.decideMakerChecker({ state: po.state, makerId: po.requester }, { id: x.p.userId, qualified: x.p.permissions.includes("dental.admin") }, "DRAFT");
    if (!v.ok) throw new DomainError(v.code, v.code === "MAKER_CANNOT_CHECK" ? "the person who raised the order cannot approve it" : v.code === "NOT_PENDING" ? "this order is not waiting for approval" : "approving needs the manager role");
    if (po.approvals.includes(x.p.userId)) throw new DomainError("ALREADY_APPROVED", "you have already approved this order");
    const next = { ...procurement.approve(po, x.p.userId), supplierRef: po.supplierRef };
    return poView(await vr.update(x, "purchase_order", po.id, next, { state: next.state }));
  });
  /** Receipt (and the supplier's invoice total when known): the goods go into stock as lots; the three-way match is advisory and stored with the order. */
  const poReceive = op({ name: "purchase-order-receive", perm: ["dental.admin", "dental.assist"], write: true, flag: "dental.inventory", entity: "purchase-order" }, async (x, i: Rec) => {
    await x.c.query("select pg_advisory_xact_lock(hashtext($1))", [`inventory:${x.orgId}`]);
    const r = await vr.get(x.c, x.orgId, "purchase_order", ident(i.poId, "poId"), true); const po = r.data as procurement.PO & { supplierRef: string; receipts?: Rec[] };
    if (!["APPROVED", "RECEIVED"].includes(po.state)) throw new DomainError("NOT_APPROVED", "only an approved order is received");
    const rid = ident(i.receiptId, "receiptId"); const lines = arr<Rec>(i.lines, "lines").map((l, n) => ({ id: ident(l.sku, `lines[${n}].sku`), qty: num(l.qty, "qty"), unitMinor: num(l.unitMinor, "unitMinor"), expiresOn: l.expiresOn ? str(l.expiresOn, "expiresOn", 10) : undefined }));
    for (const l of lines) if (!Number.isSafeInteger(l.qty) || l.qty <= 0 || !Number.isSafeInteger(l.unitMinor) || l.unitMinor < 0) throw bad("received quantities and prices are whole numbers");
    const invoice = i.invoiceTotalMinor === undefined ? null : num(i.invoiceTotalMinor, "invoiceTotalMinor"); if (invoice !== null && (!Number.isSafeInteger(invoice) || invoice < 0)) throw bad("invoiceTotalMinor is whole minor units");
    const inv = await inventory(x); let n = 0;
    for (const l of lines) { const args = { orgRef: x.orgId, sku: l.id, locationRef: "main", qty: l.qty, ...(l.expiresOn ? { expiresOn: l.expiresOn } : {}), at: x.now, byRef: x.p.userId, idempotencyKey: `${x.key}:${n}`, lotId: `${po.id}-${rid}-${l.id}`.slice(0, 80), lotNo: `${po.id}/${rid}`.slice(0, 40) };
      try { inv.receive(args as Parameters<inventoryCore.Inventory["receive"]>[0]); } catch (e) { if (e instanceof inventoryCore.InventoryError) throw new DomainError(e.code, e.message); throw e; }
      await vr.put(x, "inventory_cmd", `${Date.now().toString(36)}-${x.key}-${n++}`.slice(0, 80), { cmd: "receive", args }); }
    const receipts = [...(po.receipts ?? []), { receiptId: rid, lines: lines.map(({ id, qty, unitMinor }) => ({ id, qty, unitMinor })), invoiceTotalMinor: invoice, at: x.now, by: x.p.userId }];
    const match = procurement.matchPurchaseOrder(po.lines.map((l) => ({ id: l.sku, qty: l.qty, unitMinor: l.unitMinor })), receipts.map((rc) => ({ invoiceTotalMinor: rc.invoiceTotalMinor, lines: rc.lines })));
    const state = receipts.some((rc) => rc.invoiceTotalMinor !== null) ? "INVOICED" : "RECEIVED";
    return poView(await vr.update(x, "purchase_order", po.id, { ...po, receipts, match, state }, { state }));
  });
  const poList = op({ name: "purchase-order-list", perm: ["dental.view"] }, async (x) => ({ orders: (await vr.list(x.c, x.orgId, "purchase_order")).map(poView) }));
  const invView = op({ name: "inventory-view", perm: ["dental.view"] }, async (x) => {
    const inv = await inventory(x); const on = await clinicDay(x); const skus = (await x.c.query("select data from vertical_records where org_id=$1 and kind='inventory_cmd' and data->>'cmd'='define'", [x.orgId])).rows.map((r) => r.data.args);
    return { items: skus.map((s) => ({ sku: s.sku, name: s.name, unit: s.unit, onHand: inv.onHand(x.orgId, s.sku), min: s.min, max: s.max })), nearExpiry: inv.nearExpiry(x.orgId, on, 30), reorder: inv.reorderSuggestions(x.orgId, on), usage: inv.usageByProcedure(x.orgId, new Date(Date.parse(x.now) - 30 * 86_400_000).toISOString(), x.now) };
  });

  // ------------------------------------------------------------------ S11 equipment maintenance and downtime (KVF assets); open downtime on a chair blocks booking and calendar moves
  const EQ = { perm: ["dental.admin"], write: true as const, flag: "dental.equipment", entity: "equipment" };
  const eqRegister = op({ name: "equipment-register", ...EQ }, async (x, i: Rec) => { const e: Equipment = { assetRef: ident(i.assetRef, "assetRef"), orgRef: x.orgId, branchRef: ident(i.branchRef ?? "main", "branchRef"), name: str(i.name, "name", 120), category: str(i.category, "category", 40), resourceRefs: arr<string>(i.resourceRefs ?? [], "resourceRefs"), schedules: arr(i.schedules ?? [], "schedules") }; return view(await vr.put(x, "equipment_asset", e.assetRef, e, { state: "ACTIVE" })); });
  const eqDone = op({ name: "equipment-maintenance-done", ...EQ }, async (x, i: Rec) => { const r = await vr.get(x.c, x.orgId, "equipment_asset", ident(i.assetRef, "assetRef"), true); return view(await vr.update(x, "equipment_asset", r.id, recordMaintenance(r.data, oneOf(i.kind, "kind", ["SERVICE", "CALIBRATION", "SAFETY_TEST", "QA"]), str(i.doneOn, "doneOn", 10), await clinicDay(x)))); });
  const eqDue = op({ name: "equipment-due", perm: ["dental.view"] }, async (x) => { const today = await clinicDay(x); return { items: (await vr.list(x.c, x.orgId, "equipment_asset")).map((r) => ({ assetRef: r.id, name: r.data.name, due: maintenanceDue(r.data as Equipment, today) })) }; });
  const downOpen = op({ name: "downtime-open", ...EQ }, async (x, i: Rec) => { const existing = (await vr.list(x.c, x.orgId, "downtime")).map((r) => r.data as Downtime & { resourceRef: string }); const dt = openDowntime({ downtimeId: ident(i.downtimeId, "downtimeId"), assetRef: ident(i.resourceRef, "resourceRef"), startsAt: i.startsAt ? isoDate(i.startsAt, "startsAt") : x.now, reason: str(i.reason, "reason", 200), recordedBy: x.p.userId }, existing); return view(await vr.put(x, "downtime", dt.downtimeId, { ...dt, resourceRef: dt.assetRef }, { state: "OPEN" })); });
  const downClose = op({ name: "downtime-close", ...EQ }, async (x, i: Rec) => { const r = await vr.get(x.c, x.orgId, "downtime", ident(i.downtimeId, "downtimeId"), true); const dt = closeDowntime(r.data, i.endsAt ? isoDate(i.endsAt, "endsAt") : x.now); return view(await vr.update(x, "downtime", r.id, { ...dt, resourceRef: r.data.resourceRef }, { state: "CLOSED" })); });

  // ------------------------------------------------------------------ S15 telehealth sessions (engines telehealthSession; video provider is a mock)
  const teleCreate = op({ name: "telehealth-schedule", perm: ["dental.plan", "dental.front_desk"], write: true, flag: "dental.telehealth", entity: "telehealth" }, async (x, i: Rec) => {
    const a = (await x.c.query("select * from appointments where org_id=$1 and id=$2", [x.orgId, ident(i.appointmentId, "appointmentId")])).rows[0]; if (!a) throw new DomainError("NOT_FOUND", "appointment");
    const s = telehealthSession.schedule({ sessionId: `th-${a.id}`, orgRef: x.orgId, appointmentId: a.id, product: "DENTAL", scheduledStart: (a.starts_at as Date).toISOString(), durationMinutes: Math.round(((a.ends_at as Date).getTime() - (a.starts_at as Date).getTime()) / 60_000), clinicianRef: a.dentist_id, patientRef: a.patient_ref });
    const tok = telehealthSession.issueJoinToken(s, a.patient_ref); await vr.put(x, "telehealth", s.sessionId, { ...s, patientTokenHash: tok.tokenHash }, { patientRef: a.patient_ref, state: (s as Rec).state });
    return { id: s.sessionId, patientJoinToken: tok.token, note: "The video provider is a mock; nothing is recorded." };
  });

  // ------------------------------------------------------------------ S18 accountant export (engines ledgerExport: one column set for every product, no tax-authority filing)
  const ledger = op({ name: "ledger-export", perm: BILL, audit: true, entity: "export" }, async (x, i: { month: string }) => {
    if (!/^\d{4}-\d{2}$/.test(i.month ?? "")) throw bad("month is YYYY-MM");
    const vat = (await x.c.query("select value from config where org_id=$1 and key='vat' order by version desc limit 1", [x.orgId])).rows[0]?.value ?? { categories: [{ code: "EXEMPT", rateBps: 0, label: "Medical service (exempt)" }], pricesIncludeVat: true, rounding: "LINE" };
    const tz = (await x.cfg()).timezone;
    const invs = (await x.c.query("select invoice from invoices where org_id=$1 and status='ISSUED'", [x.orgId])).rows.map((r) => r.invoice as Invoice).filter((v) => !!v.issuedAt && localDate(v.issuedAt, tz).startsWith(i.month));
    const docs = invs.map((v) => ({ product: "DENTAL" as const, orgRef: x.orgId, branchRef: "main", docType: "INVOICE" as const, docNo: v.number, docDate: localDate(v.issuedAt!, tz), customerRef: v.patientRef, currency: v.currency, exponent: 2, lines: v.lines.map((l, n) => ({ lineNo: n + 1, itemCode: l.code, description: l.code, quantity: l.qty, amountMinor: l.qty * l.unitMinor - l.discountMinor, vatCategory: (vat.categories[0]?.code ?? "EXEMPT") as string })) }));
    const out = ledgerExport.buildExport(docs, { orgRef: x.orgId, branchRef: "main", month: i.month }, vat); return { filename: `dental-ledger-${i.month}.csv`, csv: out.csv, rows: out.rows, totals: out.totals, problems: out.problems };
  });

  // ------------------------------------------------------------------ S19 data-protection requests and patient export (engines dataProtection)
  const DSR_POLICY = { market: "EG", responseDays: 30, extensionDays: 30 };
  const dsrOpen = op({ name: "data-request-open", perm: ["dental.admin"], write: true, flag: "dental.data_requests", entity: "data-request" }, async (x, i: Rec) => { const patientRef = ident(i.patientRef, "patientRef"); await patientDob(x.c, x.orgId, patientRef); const d = dataProtection.receiveRequest({ requestId: ident(i.requestId, "requestId"), orgRef: x.orgId, subjectRef: patientRef, kind: oneOf(i.kind, "kind", ["ACCESS", "PORTABILITY", "CORRECTION", "ERASURE", "OBJECTION"]), receivedAt: x.now, byRef: x.p.userId }, DSR_POLICY); return view(await vr.put(x, "data_request", d.requestId, d, { patientRef, state: d.state })); });
  const dsrMove = op({ name: "data-request-move", perm: ["dental.admin"], write: true, flag: "dental.data_requests", entity: "data-request" }, async (x, i: Rec) => { const r = await vr.get(x.c, x.orgId, "data_request", ident(i.requestId, "requestId"), true); const d = dataProtection.moveRequest(r.data, oneOf(i.to, "to", ["IDENTITY_VERIFIED", "IN_PROGRESS", "FULFILLED", "PARTIALLY_FULFILLED", "REFUSED", "WITHDRAWN"]), x.now, x.p.userId, { ...(i.identityMethod ? { identityMethod: str(i.identityMethod, "identityMethod", 80) } : {}), ...(i.note ? { note: str(i.note, "note", 300) } : {}) }); return view(await vr.update(x, "data_request", r.id, d, { state: d.state })); });
  /** Export manifest for an ACCESS or PORTABILITY request: every record of the patient with its SHA-256; the erasure of clinical records is never automatic (retention without counsel periods means retain). */
  const dsrExport = op({ name: "data-request-export", perm: ["dental.admin"], write: true, audit: true, entity: "data-request" }, async (x, i: { requestId: string }) => {
    let r = await vr.get(x.c, x.orgId, "data_request", i.requestId, true); if (!["IDENTITY_VERIFIED", "IN_PROGRESS"].includes(r.state)) throw new DomainError("INVALID_TRANSITION", "verify the requester's identity first");
    if (r.state === "IDENTITY_VERIFIED") { const d = dataProtection.moveRequest(r.data, "IN_PROGRESS", x.now, x.p.userId); r = await vr.update(x, "data_request", r.id, d, { state: d.state }); }
    const ref = r.patient_ref; const parts: { recordType: string; recordId: string; mimeType: string; bytes: Buffer }[] = [];
    for (const [t, sql] of [["patient", "select patient_ref id, dob, profile from patients where org_id=$1 and patient_ref=$2"], ["exam", "select id, version, status, findings from exams where org_id=$1 and patient_ref=$2"], ["plan", "select id, plan from plans where org_id=$1 and patient_ref=$2"], ["note", "select id, note from notes where org_id=$1 and patient_ref=$2"], ["consent", "select id, consent from consents where org_id=$1 and patient_ref=$2"], ["prescription", "select id, rx from prescriptions where org_id=$1 and patient_ref=$2"], ["invoice", "select id, invoice from invoices where org_id=$1 and patient_ref=$2"], ["appointment", "select id, appointment from appointments where org_id=$1 and patient_ref=$2"]] as const)
      for (const row of (await x.c.query(sql, [x.orgId, ref])).rows) parts.push({ recordType: t, recordId: String(row.id), mimeType: "application/json", bytes: Buffer.from(JSON.stringify(row)) });
    const m = dataProtection.exportManifest(r.data, parts, x.now); return { ...m, records: parts.map((p) => ({ recordType: p.recordType, recordId: p.recordId, content: JSON.parse(p.bytes.toString()) })) };
  });
  const retention = op({ name: "retention-review", perm: ["dental.admin"] }, async (x) => {
    const rules = (await x.c.query("select value from config where org_id=$1 and key='retention_rules' order by version desc limit 1", [x.orgId])).rows[0]?.value ?? [];
    const patients = (await x.c.query("select patient_ref, created_at from patients where org_id=$1 limit 500", [x.orgId])).rows;
    const today = await clinicDay(x); const { timezone: tz } = await x.cfg();
    const d = patients.map((p) => ({ patientRef: p.patient_ref, ...dataProtection.retentionDecision({ recordType: "DENTAL_RECORD", recordId: p.patient_ref, subjectRef: p.patient_ref, orgRef: x.orgId, market: "EG", createdOn: localDate((p.created_at as Date).toISOString(), tz), lastActivityOn: localDate((p.created_at as Date).toISOString(), tz) }, rules, [], today) }));
    return { counselPeriodsConfigured: rules.length > 0, decisions: d, note: "Without counsel-approved periods every record is retained; nothing is deleted by this review." };
  });

  // ------------------------------------------------------------------ S21 referrals (KVF referrals): inbound referral, consented referrer link, public referrer view
  const REF = { perm: ["dental.front_desk", "dental.plan"], write: true as const, flag: "dental.referrer_portal", entity: "referral" };
  const refReceive = op({ name: "referral-receive", ...REF }, async (x, i: Rec) => { const patientRef = ident(i.patientRef, "patientRef"); await patientDob(x.c, x.orgId, patientRef); const rf = receiveReferral({ referralId: ident(i.referralId, "referralId"), orgRef: x.orgId, patientRef, referrerRef: str(i.referrerRef, "referrerRef", 120), reason: str(i.reason, "reason", 300), at: x.now }); return view(await vr.put(x, "referral", rf.referralId, rf, { patientRef, state: rf.state })); });
  const refMove = op({ name: "referral-move", ...REF }, async (x, i: Rec) => { const r = await vr.get(x.c, x.orgId, "referral", ident(i.referralId, "referralId"), true); const rf = moveReferral(r.data as Referral, oneOf(i.to, "to", ["ACCEPTED", "DECLINED", "SCHEDULED", "SEEN", "RESULT_RELEASED", "CLOSED", "CANCELLED"]), { at: x.now, by: x.p.userId, ...(i.note ? { note: str(i.note, "note", 300) } : {}), ...(i.scheduledFor ? { scheduledFor: isoDate(i.scheduledFor, "scheduledFor") } : {}) }); return view(await vr.update(x, "referral", r.id, rf, { state: rf.state })); });
  const refLink = op({ name: "referral-link", ...REF }, async (x, i: Rec) => {
    const r = await vr.get(x.c, x.orgId, "referral", ident(i.referralId, "referralId")); const consentRef = ident(i.consentRef, "consentRef");
    if (!(await x.c.query("select 1 from consents where org_id=$1 and id=$2 and patient_ref=$3 and not withdrawn", [x.orgId, consentRef, r.patient_ref])).rowCount) throw new DomainError("CONSENT_REQUIRED", "the patient's consent to share with the referrer is required");
    const secret = randomBytes(24).toString("base64url"); const l = issueReferrerLink(r.data as Referral, { linkId: ident(i.linkId, "linkId"), secret, days: num(i.days ?? 30, "days"), now: x.now, consentRef });
    await vr.put(x, "referrer_link", l.linkId, l, { state: "ACTIVE" }); return { id: l.linkId, url: `/v1/public/referrals/${x.orgId}/${l.linkId}?s=${secret}`, expiresAt: l.expiresAt };
  });
  /** Public (no account): the referrer opens their link; the secret is compared by hash in constant time; the view has no staff notes. */
  async function refOpen(orgId: string, linkId: string, secret: string) {
    return d.db.tenant(orgId, async (c) => { const l = (await vr.find(c, orgId, "referrer_link", linkId))?.data as ReferrerLink | undefined; const ok = openReferrerLink(l, secret, d.now()); const rf = (await vr.get(c, orgId, "referral", ok.referralId)).data as Referral; return referrerView(rf); });
  }

  // ------------------------------------------------------------------ S23 QR self check-in (KVF queue tokens): signed, expiring, bound to organisation and branch
  const qrSecret = () => process.env.KD_CHECKIN_SECRET ?? createHmac("sha256", "kd-dev").update("checkin").digest("hex");
  const qrIssue = op({ name: "checkin-qr", perm: FD, write: true, flag: "dental.self_checkin", entity: "queue-ticket" }, async (x, i: Rec) => { const a = (await x.c.query("select id, starts_at from appointments where org_id=$1 and id=$2 and state in ('BOOKED','CONFIRMED')", [x.orgId, ident(i.appointmentId, "appointmentId")])).rows[0]; if (!a) throw new DomainError("NOT_FOUND", "bookable appointment"); const exp = new Date(Math.max(Date.parse(x.now), (a.starts_at as Date).getTime()) + 2 * 3_600_000).toISOString(); return { id: a.id, token: checkinToken(qrSecret(), { orgRef: x.orgId, branchRef: "main", visitRef: a.id, expiresAt: exp }), expiresAt: exp }; });
  async function qrCheckin(orgId: string, token: string) {
    return d.db.tenant(orgId, async (c) => {
      const { visitRef } = readCheckinToken(qrSecret(), token, { orgRef: orgId, branchRef: "main", now: d.now() });
      const a = (await c.query("select * from appointments where org_id=$1 and id=$2 for update", [orgId, visitRef])).rows[0]; if (!a || !["BOOKED", "CONFIRMED"].includes(a.state)) throw new DomainError("INVALID_TRANSITION", "this visit cannot be checked in");
      const ap = a.appointment; const n = { ...ap, state: { ...ap.state, state: "CHECKED_IN", version: ap.state.version + 1, history: [...ap.state.history, { from: ap.state.state, to: "CHECKED_IN", event: "check_in", actor: "patient:qr", at: d.now(), key: `qr:${visitRef}` }] } };
      await c.query("update appointments set appointment=$3, state='CHECKED_IN', rv=rv+1 where org_id=$1 and id=$2", [orgId, visitRef, JSON.stringify(n)]);
      return { checkedIn: true, visit: visitRef.slice(-4) };
    });
  }
  return { bookingSlots: slots, bookingHold: hold, bookingConfirm: confirm, bookingRelease: release, bookingSweep: sweep, waitJoin, waitOffer, waitAnswer, waitList, formCreate, formPublish, formRevise, formList, formSubmit, formHistory, instalPlan, instalStatus, eligibility, insuranceShare: share, preauth, followups, fbSubmit, fbSummary, followupQueue, feedbackInvite, surveyResponse, complaintMove, kpis, invDefine, invReceive, invConsume, invAdjust, invView, poFromReorder, poApprove, poReceive, poList, eqRegister, eqDone, eqDue, downOpen, downClose, teleCreate, ledger, dsrOpen, dsrMove, dsrExport, retention, refReceive, refMove, refLink, refOpen, qrIssue, qrCheckin };
}
