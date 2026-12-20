import { NID_TOKEN_DOMAIN } from "./contract-wire.ts";
import { blindIndex, hasArabicLetters, maskNationalId, normalizePhone, rankCandidates } from "@kiorly/patient-identity";
import type { PatientRecord } from "@kiorly/patient-identity";
import { DomainError } from "@kiorly/vertical-framework";
import type { Ctx, Deps, Op, Rec } from "./core.ts";
import type { Tx } from "./db.ts";

/**
 * E10 patient identity on the shared package @kiorly/patient-identity (0.1.x). At registration the practice's existing patients are ranked against the new
 * one (rankCandidates: national id, phone, date of birth, Arabic and Latin name similarity) and likely duplicates are RETURNED for the front desk to review;
 * nothing is merged automatically. Identifiers are kept as blind-index tokens (blindIndex, HMAC-SHA256 with the deployment's key KD_IDENTITY_KEY): the raw
 * national id is never stored (only its masked form for display), and look-up by national id or phone goes through the tokens, within the practice only.
 * Without a key, national ids are refused (they could not be stored safely) and duplicate warnings use name, date of birth and phone only.
 */
const NID = NID_TOKEN_DOMAIN;
export const identityKey = (d: Deps): string | null => { const k = d.identityKey ?? process.env.KD_IDENTITY_KEY; return k && k.length >= 32 ? k : null; };
const e164 = (raw?: string) => (raw ? normalizePhone(raw, "EG").e164 : null);
const nidOf = (v: unknown): string | null => { if (v === undefined || v === null || v === "") return null; const s = String(v).replace(/\s|-/g, ""); if (!/^\d{14}$/.test(s)) throw new DomainError("BAD_REQUEST", "a national id is 14 digits"); return s; };

export function identity(d: Deps) {
  const key = () => identityKey(d);
  const tokens = (i: { nationalId?: string | null; phone?: string | null }) => {
    const k = key(); if (!k) return [] as { purpose: "nid" | "mobile"; token: string }[];
    const out: { purpose: "nid" | "mobile"; token: string }[] = [];
    if (i.nationalId) { const t = blindIndex(i.nationalId, k, "nid"); if (t) out.push({ purpose: "nid", token: t }); }
    const ph = e164(i.phone ?? undefined); if (ph) { const t = blindIndex(ph, k, "mobile"); if (t) out.push({ purpose: "mobile", token: t }); }
    return out;
  };
  const record = (r: { ref: string; name?: string; dob?: string; phone?: string | null; nidToken?: string | null }): PatientRecord => ({ id: r.ref, ...(r.dob ? { dob: r.dob } : {}), ...(r.name ? (hasArabicLetters(r.name) ? { nameAr: r.name } : { nameEn: r.name }) : {}),
    ...(e164(r.phone ?? undefined) ? { mobileE164: e164(r.phone ?? undefined)! } : {}), ...(r.nidToken ? { externalIds: [{ system: NID, value: r.nidToken }] } : {}) });
  /** Validates the national id; with no key a national id is refused. Returns what the registry stores: the tokens and the masked id. */
  function prepare(i: Rec) {
    const nid = nidOf(i.nationalId); if (nid && !key()) throw new DomainError("IDENTITY_NOT_CONFIGURED", "national ids need the deployment's identity key (KD_IDENTITY_KEY)");
    const phone = typeof i.profile?.phone === "string" ? i.profile.phone : null;
    return { nid, phone, toks: tokens({ nationalId: nid, phone }), masked: nid ? maskNationalId(nid) : null };
  }
  async function saveTokens(c: Tx, orgId: string, ref: string, toks: { purpose: string; token: string }[]) {
    for (const t of toks) await c.query("insert into patient_identity_tokens(org_id,patient_ref,purpose,token) values($1,$2,$3,$4) on conflict (org_id,patient_ref,purpose) do update set token=excluded.token", [orgId, ref, t.purpose, t.token]);
  }
  /** Likely duplicates in this practice: candidates share a token or the date of birth; the shared matcher ranks them. Never merges. */
  async function duplicates(c: Tx, orgId: string, q: { ref: string; name?: string; dob: string; exactDob: boolean; phone?: string | null; toks: { purpose: string; token: string }[] }) {
    const nidTok = q.toks.find((t) => t.purpose === "nid")?.token ?? null;
    const rows = (await c.query(`select p.patient_ref, case when p.dob_precision='DAY' then to_char(p.dob,'YYYY-MM-DD') end dob, p.profile, (select token from patient_identity_tokens t where t.org_id=p.org_id and t.patient_ref=p.patient_ref and t.purpose='nid') nid
      from patients p where p.org_id=$1 and p.patient_ref<>$2 and ((p.dob=$3::date and p.dob_precision='DAY') or exists (select 1 from patient_identity_tokens t where t.org_id=p.org_id and t.patient_ref=p.patient_ref and t.token = any($4))) limit 200`, [orgId, q.ref, q.exactDob ? q.dob : null, q.toks.map((t) => t.token)])).rows;
    const cands = rows.map((r) => record({ ref: r.patient_ref, name: r.profile?.fullName, ...(r.dob ? { dob: String(r.dob) } : {}), /* read as text: a Date would shift a day in the host time zone; a date that is not exact is never matched on */ phone: r.profile?.phone ?? null, nidToken: r.nid }));
    return rankCandidates(record({ ref: q.ref, ...(q.name ? { name: q.name } : {}), ...(q.exactDob ? { dob: q.dob } : {}), phone: q.phone ?? null, nidToken: nidTok }), cands)
      .filter((m) => m.outcome === "VERIFIED_EXISTING" || m.outcome === "POSSIBLE_MATCH" || m.outcome === "CONFLICT")
      .map((m) => ({ patientRef: m.candidateId, outcome: m.outcome, score: Math.round(m.score * 100) / 100 })).slice(0, 5);
  }
  return { prepare, saveTokens, duplicates, tokens };
}

export function identityApi(d: Deps, op: Op) {
  const id = identity(d);
  /** Look-up by national id or phone through the blind-index tokens, in this practice only. */
  const lookup = op({ name: "patient-identity-lookup", perm: ["dental.front_desk", "dental.view"] }, async (x: Ctx, i: Rec) => {
    if (!identityKey(d)) throw new DomainError("IDENTITY_NOT_CONFIGURED", "look-up by identifier needs the deployment's identity key (KD_IDENTITY_KEY)");
    const nid = nidOf(i.nationalId); const phone = typeof i.phone === "string" && i.phone.trim() ? i.phone : null;
    if (!nid && !phone) throw new DomainError("BAD_REQUEST", "give a national id or a phone number");
    const toks = id.tokens({ nationalId: nid, phone }); if (!toks.length) return { patients: [] };
    const rows = (await x.c.query("select distinct p.patient_ref, p.profile->>'fullName' n from patient_identity_tokens t join patients p on p.org_id=t.org_id and p.patient_ref=t.patient_ref where t.org_id=$1 and t.token = any($2) order by 1 limit 20", [x.orgId, toks.map((t) => t.token)])).rows;
    return { patients: rows.map((r) => ({ patientRef: r.patient_ref, fullName: r.n ?? null })) };
  });
  return { patientIdentityLookup: lookup };
}
