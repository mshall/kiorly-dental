import { createHash, randomBytes } from "node:crypto";
import { DomainError } from "@kiorly/vertical-framework";
import { DOB_PRECISIONS, alertsOf, ageYearsAt, dobFromAge, latestDob, storedDob, validateProfile } from "@kiorly/dental-domain";
import type { DobPrecision, PatientProfile } from "@kiorly/dental-domain";
import { clinicDay, GateError, bad, checkRev, dateOnly, effectiveFlags, ident, isoDate, notFound, obj, oneOf, row, str } from "./core.ts";
import { DEFAULT_ONBOARDING_POLICIES, assessCompleteness, hasArabicLetters } from "@kiorly/patient-identity";
import type { Ctx, Deps, Op, Rec } from "./core.ts";
import { identity } from "./identity.ts";

const FD = ["dental.front_desk", "dental.chart", "dental.plan", "dental.admin"];
const sha = (s: string) => createHash("sha256").update(s).digest("hex");
const cleanProfile = (v: unknown): PatientProfile => {
  const o = obj(v, "profile");
  const p: PatientProfile = { fullName: String(o.fullName ?? ""), ...(o.phone !== undefined ? { phone: String(o.phone) } : {}), ...(o.sex ? { sex: o.sex } : {}), locale: o.locale === "ar" ? "ar" : "en", messagingOptIn: o.messagingOptIn === true,
    allergies: o.allergies ?? [], conditions: o.conditions ?? [], medications: o.medications ?? [], ...(typeof o.pregnant === "boolean" ? { pregnant: o.pregnant } : {}), ...(typeof o.anticoagulant === "boolean" ? { anticoagulant: o.anticoagulant } : {}), ...(o.notes ? { notes: String(o.notes) } : {}) };
  const issues = validateProfile(p); if (issues.length) throw new DomainError("PROFILE_INVALID", issues.join("; "));
  return p;
};
/** `today` is the clinic's day. `youngestAge` is stated only when the date of birth is not exact. */
export const patientView = (r: Rec, today: string) => {
  const dob = dateOnly(r.dob as Date); const precision = r.dob_precision as DobPrecision; const profile = (r.profile ?? undefined) as PatientProfile | undefined;
  return { id: r.patient_ref, patientRef: r.patient_ref, dob, dobPrecision: precision, age: Math.max(0, ageYearsAt(dob, today)), ...(precision === "DAY" ? {} : { youngestAge: Math.max(0, ageYearsAt(latestDob(dob, precision), today)) }), ...(profile ? { profile } : {}), alerts: alertsOf(profile), rev: r.profile_rv, ...(r.registration ? { registration: r.registration as Rec } : {}) };
};

export function patientsApi(op: Op, d: Deps) {
  const ident_ = identity(d);
  const registerPatient = op({ name: "register-patient", perm: FD, write: true, entity: "patient" }, async (x, i: Rec) => {
    const ref = ident(i.patientRef, "patientRef"); const today = await clinicDay(x);
    // an exact date, a month, a year, or only an estimated age: what is known is stored with how precisely it is known, never as if it were exact
    const estimated = (i.dob === undefined || i.dob === "") && i.estimatedAge !== undefined;
    const precision: DobPrecision = estimated ? "ESTIMATED" : i.dobPrecision === undefined ? "DAY" : oneOf(i.dobPrecision, "dobPrecision", DOB_PRECISIONS);
    if (estimated && !(Number.isInteger(i.estimatedAge) && i.estimatedAge >= 0 && i.estimatedAge <= 120)) throw bad("estimatedAge is a whole number of years from 0 to 120");
    if (!estimated && precision === "ESTIMATED") throw bad("an estimated date of birth is given as estimatedAge");
    const dob = estimated ? dobFromAge(i.estimatedAge as number, today) : storedDob(isoDate(i.dob, "dob").slice(0, 10), precision);
    if (dob > today) throw bad("date of birth is in the future");
    // two desks registering the same person at once must see each other's record, so the duplicate warning is not lost to timing
    await x.c.query("select pg_advisory_xact_lock(hashtext($1))", [`register:${x.orgId}`]);
    const idn = ident_.prepare(i); const profile = i.profile ? { ...cleanProfile(i.profile), ...(idn.masked ? { nationalIdMasked: idn.masked } : {}) } : (idn.masked ? { nationalIdMasked: idn.masked } : null);
    // Registration completeness on the shared policy (@kiorly/patient-identity, dental). An integrated department keeps only the reference: the host system of record
    // owns registration. No mobile or national id is required by default, and nothing is filled in with a placeholder.
    let completeness: { workflow: string; level: string; provisional: boolean; missing: string[] } | undefined;
    if (x.org.structure === "INDEPENDENT_ORGANIZATION") {
      const workflow = i.workflow === undefined ? "walk_in_quick" : oneOf(i.workflow, "workflow", ["standard", "walk_in_quick", "emergency", "guardian_dependent"] as const);
      const name = typeof i.profile?.fullName === "string" ? i.profile.fullName.trim() : "";
      const representative = i.guardianRef ? { name: ident(i.guardianRef, "guardianRef"), relationship: str(i.guardianRelationship, "guardianRelationship", 60) } : undefined;
      const noMobileReason = i.noMobileReason === undefined ? undefined : oneOf(i.noMobileReason, "noMobileReason", ["PATIENT_HAS_NONE", "PATIENT_DECLINED", "USES_CAREGIVER_PHONE"] as const);
      const a = assessCompleteness({ id: ref, dob, ...(name ? (hasArabicLetters(name) ? { nameAr: name } : { nameEn: name }) : {}), ...(idn.phone ? { mobileE164: idn.phone } : {}),
        ...(i.profile?.sex ? { sex: i.profile.sex === "F" ? "female" : i.profile.sex === "M" ? "male" : "other" } : {}), ...(representative ? { representative } : {}), ...(noMobileReason ? { noMobileReason } : {}) } as never, DEFAULT_ONBOARDING_POLICIES.dental, workflow);
      if (a.blocking) throw new GateError("REGISTRATION_INCOMPLETE", `registration needs: ${a.missingRequired.join(", ")}`, { key: "registration", scope: "patient", reasons: a.missingRequired });
      completeness = { workflow, level: a.level, provisional: a.provisional, missing: a.missingRequired };
    }
    const possibleDuplicates = await ident_.duplicates(x.c, x.orgId, { ref, ...(i.profile?.fullName ? { name: String(i.profile.fullName) } : {}), dob, exactDob: precision === "DAY", phone: idn.phone, toks: idn.toks }); // E10: warn, never merge
    const registration = completeness ? { ...completeness, policy: "dental", at: x.now, source: "STAFF_DESK" } : null;
    await x.c.query("insert into patients(org_id,patient_ref,dob,dob_precision,profile,registration) values($1,$2,$3,$6,$4,$5)", [x.orgId, ref, dob, profile ? JSON.stringify(profile) : null, registration ? JSON.stringify(registration) : null, precision]);
    await ident_.saveTokens(x.c, x.orgId, ref, idn.toks);
    // ADR-110 evaluate-only after local registration (canonical flag_state + flagGate; launch-locked OFF by default → no-op; never sends).
    try {
      const { MarketplaceAcquisitionEvaluateService } = await import("./marketplace-acquisition/marketplace-acquisition-evaluate.ts");
      const flagRows = (await x.c.query("select key, enabled, gate_evidence from flag_state where org_id=$1", [x.orgId])).rows as { key: string; enabled: boolean; gate_evidence?: string | null }[];
      const flags = effectiveFlags(flagRows);
      new MarketplaceAcquisitionEvaluateService({
        isEnabled: (key: string) => flags.has(key),
      }).afterLocalRegistration({
        orgId: x.orgId,
        patientId: ref,
        market: "EG",
        // Desk-entered phone is not ownership proof; Passport OTP / verified contact only.
        phoneVerified: false,
      });
    } catch {
      /* fail-open */
    }
    return { id: ref, patientRef: ref, possibleDuplicates, ...(completeness ? { completeness } : {}) };
  });
  const updateProfile = op({ name: "update-patient-profile", perm: FD, write: true, entity: "patient" }, async (x, i: Rec) => {
    const ref = ident(i.patientRef, "patientRef"); const r = await row(x.c, "patients", x.orgId, ref, true);
    if (i.expectedRev !== undefined && i.expectedRev !== r.profile_rv) throw new DomainError("VERSION_CONFLICT", `expected revision ${String(i.expectedRev)}, record is at ${String(r.profile_rv)}`);
    const next = { ...cleanProfile(i.profile), ...(r.profile?.nationalIdMasked ? { nationalIdMasked: r.profile.nationalIdMasked } : {}) }; // the masked id is kept (the raw one was never stored)
    // an update is held to the same policy as the registration it changes: it cannot take away what that registration required
    let registration = r.registration as Rec | null;
    if (registration && x.org.structure === "INDEPENDENT_ORGANIZATION") {
      const name = next.fullName.trim(); const phone = next.phone ?? null;
      const a = assessCompleteness({ id: ref, dob: dateOnly(r.dob as Date), ...(hasArabicLetters(name) ? { nameAr: name } : { nameEn: name }), ...(phone ? { mobileE164: phone } : {}),
        ...(next.sex ? { sex: next.sex === "F" ? "female" : next.sex === "M" ? "male" : "other" } : {}) } as never, DEFAULT_ONBOARDING_POLICIES.dental, registration.workflow);
      registration = { ...registration, level: a.level, provisional: a.provisional, missing: a.missingRequired, updatedAt: x.now };
    }
    await x.c.query("update patients set profile=$3, registration=$4, profile_rv=profile_rv+1 where org_id=$1 and patient_ref=$2", [x.orgId, ref, JSON.stringify(next), registration ? JSON.stringify(registration) : null]);
    const toks = ident_.tokens({ phone: next.phone ?? null }); await x.c.query("delete from patient_identity_tokens where org_id=$1 and patient_ref=$2 and purpose='mobile'", [x.orgId, ref]); await ident_.saveTokens(x.c, x.orgId, ref, toks); // E10: phone token follows the profile
    return { ...patientView(await row(x.c, "patients", x.orgId, ref), await clinicDay(x)) };
  });
  const getPatient = op({ name: "get-patient", perm: ["dental.view"], audit: true, entity: "patient" }, async (x, i: { patientRef: string }) => patientView(await row(x.c, "patients", x.orgId, i.patientRef), await clinicDay(x)));
  const searchPatients = op({ name: "search-patients", perm: ["dental.view"] }, async (x, i: { q?: string; limit?: number }) => {
    const q = (i.q ?? "").trim().slice(0, 60); const lim = Math.min(Math.max(Number(i.limit) || 30, 1), 100);
    const like = `%${q.replace(/[\\%_]/g, "\\$&")}%`;
    const rows = (await x.c.query("select * from patients where org_id=$1 and ($2='' or patient_ref ilike $3 or profile->>'fullName' ilike $3 or profile->>'phone' ilike $3) order by coalesce(profile->>'fullName', patient_ref) limit $4", [x.orgId, q, like, lim])).rows;
    const today = await clinicDay(x);
    return { patients: rows.map((r) => { const v = patientView(r as Rec, today); return { patientRef: v.patientRef, dob: v.dob, dobPrecision: v.dobPrecision, age: v.age, fullName: v.profile?.fullName ?? null, alerts: v.alerts.filter((a) => a.kind === "ALLERGY").length }; }) };
  });

  /** One round trip for the chart header: alerts, last examinations, plans, next visits, recalls and the balance. Ids and states only; no free text. */
  const summary = op({ name: "patient-summary", perm: ["dental.view"], audit: true, entity: "patient" }, async (x, i: { patientRef: string }) => {
    const ref = i.patientRef; const p = patientView(await row(x.c, "patients", x.orgId, ref), await clinicDay(x));
    const q = async (sql: string) => (await x.c.query(sql, [x.orgId, ref])).rows as Rec[];
    const [exam] = await q("select id, version, status, dentition from exams where org_id=$1 and patient_ref=$2 order by version desc limit 1");
    const [perio] = await q("select id, version, status from perio_charts where org_id=$1 and patient_ref=$2 order by version desc limit 1");
    const plans = await q("select id, clinical_state from plans where org_id=$1 and patient_ref=$2 order by created_at desc limit 10");
    const appts = await q("select id, state, starts_at, chair_id from appointments where org_id=$1 and patient_ref=$2 and state in ('BOOKED','CONFIRMED','CHECKED_IN','IN_CHAIR') order by starts_at limit 5");
    const recalls = await q("select id, kind, due_on, state from recalls where org_id=$1 and patient_ref=$2 and state in ('DUE','CONTACTED','BOOKED') order by due_on limit 5");
    const { currency } = await x.cfg();
    const [bal] = (await x.c.query("select coalesce(sum((select coalesce(sum((l->>'qty')::int*(l->>'unitMinor')::int-(l->>'discountMinor')::int),0) from jsonb_array_elements(invoice->'lines') l) - (select coalesce(sum(case when r->>'kind'='PAYMENT' then (r->>'amountMinor')::int else -(r->>'amountMinor')::int end),0) from jsonb_array_elements(invoice->'receipts') r) - (select coalesce(sum((w->>'amountMinor')::int),0) from jsonb_array_elements(coalesce(invoice->'writeOffs','[]'::jsonb)) w)) filter (where invoice->>'currency'=$3),0)::int as due, array_remove(array_agg(distinct nullif(invoice->>'currency',$3)),null) as other from invoices where org_id=$1 and patient_ref=$2 and status='ISSUED'", [x.orgId, ref, currency])).rows as Rec[];
    const [counts] = await q("select (select count(*) from attachments where org_id=$1 and patient_ref=$2 and archived_at is null)::int attachments, (select count(*) from consents where org_id=$1 and patient_ref=$2 and not withdrawn)::int consents, (select count(*) from notes where org_id=$1 and patient_ref=$2)::int notes");
    return { patient: p, latestExam: exam ?? null, latestPerio: perio ?? null, plans: plans.map((r) => ({ id: r.id, state: r.clinical_state })), upcoming: appts.map((r) => ({ id: r.id, state: r.state, start: (r.starts_at as Date).toISOString(), chairId: r.chair_id })),
      recalls: recalls.map((r) => ({ id: r.id, kind: r.kind, dueOn: dateOnly(r.due_on as Date), state: r.state })), balanceDueMinor: bal?.due ?? 0, balanceCurrency: currency, ...(bal?.other?.length ? { excludedCurrencies: bal.other } : {}), counts };
  });

  // ---- patient app link: staff issue a one-time code, the patient enters it in the Kiorly app, the platform redeems it with its service token
  const linkCode = op({ name: "issue-link-code", perm: FD, write: true, flag: "dental.patient_app", entity: "patient-link" }, async (x, i: Rec) => {
    const ref = ident(i.patientRef, "patientRef"); await row(x.c, "patients", x.orgId, ref);
    const code = randomBytes(5).toString("hex").toUpperCase(); const exp = new Date(Date.parse(x.now) + 15 * 60_000).toISOString();
    await x.c.query("insert into link_codes(org_id,code_hash,patient_ref,expires_at,created_by) values($1,$2,$3,$4,$5)", [x.orgId, sha(`${x.orgId}:${code}`), ref, exp, x.p.userId]);
    return { id: `link:${ref}`, code, expiresAt: exp };
  });
  const redeem = op({ name: "redeem-link-code", perm: ["dental.patient_service"], write: true, flag: "dental.patient_app", entity: "patient-link" }, async (x, i: Rec) => {
    const code = str(i.code, "code", 20).toUpperCase().replace(/[^A-F0-9]/g, ""); const user = ident(i.kiorexUserRef, "kiorexUserRef");
    const r = await x.c.query("update link_codes set used_at=$3 where org_id=$1 and code_hash=$2 and used_at is null and expires_at > $3 returning patient_ref", [x.orgId, sha(`${x.orgId}:${code}`), x.now]);
    if (!r.rowCount) throw new DomainError("LINK_CODE_INVALID", "the code is wrong, expired or already used");
    const ref = r.rows[0].patient_ref as string;
    await x.c.query("insert into patient_links(org_id,kiorex_user_ref,patient_ref) values($1,$2,$3) on conflict (org_id,kiorex_user_ref,patient_ref) do update set revoked_at=null, linked_at=$4", [x.orgId, user, ref, x.now]);
    return { id: `link:${ref}`, patientRef: ref };
  });
  const revokeLink = op({ name: "revoke-link", perm: ["dental.patient_service", ...FD], write: true, entity: "patient-link" }, async (x, i: Rec) => {
    const r = await x.c.query("update patient_links set revoked_at=$4 where org_id=$1 and kiorex_user_ref=$2 and patient_ref=$3 and revoked_at is null returning patient_ref", [x.orgId, ident(i.kiorexUserRef, "kiorexUserRef"), ident(i.patientRef, "patientRef"), x.now]);
    if (!r.rowCount) throw notFound("active link");
    return { id: `link:${i.patientRef}`, revoked: true };
  });
  void checkRev; void (null as unknown as Ctx);
  return { registerPatient, updateProfile, getPatient, searchPatients, summary, linkCode, redeem, revokeLink };
}
