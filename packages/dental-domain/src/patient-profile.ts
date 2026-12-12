import { DomainError } from "@kiorly/vertical-framework";
import { isTooth } from "./numbering.ts";

/** Demographics and medical alerts kept by an independent dental organisation. In an integrated department the host Clinic is the system of record and KDE keeps only the reference. */
export interface PatientProfile {
  fullName: string; phone?: string; sex?: "F" | "M" | "OTHER"; locale: "en" | "ar"; messagingOptIn: boolean;
  allergies: string[]; conditions: string[]; medications: string[]; pregnant?: boolean; anticoagulant?: boolean; notes?: string;
}
export function validateProfile(p: PatientProfile): string[] {
  const out: string[] = [];
  if (!p.fullName?.trim() || p.fullName.length > 120) out.push("full name up to 120 characters");
  if (p.phone !== undefined && !/^\+?[0-9 ()-]{6,20}$/.test(p.phone)) out.push("phone number");
  if (!["en", "ar"].includes(p.locale)) out.push("locale");
  for (const k of ["allergies", "conditions", "medications"] as const) { if (!Array.isArray(p[k]) || p[k].length > 30 || p[k].some((x) => typeof x !== "string" || !x.trim() || x.length > 100)) out.push(`${k}: up to 30 entries of up to 100 characters`); }
  if (p.notes && p.notes.length > 1000) out.push("notes up to 1000 characters");
  return out;
}
/** Short alert strings for the chart banner (allergy first; they are a prompt, never a substitute for taking a history). */
export function alertsOf(p: PatientProfile | undefined): { kind: "ALLERGY" | "CONDITION" | "MEDICATION" | "PREGNANCY" | "ANTICOAGULANT"; text: string }[] {
  if (!p) return [];
  // a record holding only a masked identifier has no lists yet
  return [...(p.allergies ?? []).map((text) => ({ kind: "ALLERGY" as const, text })), ...(p.anticoagulant ? [{ kind: "ANTICOAGULANT" as const, text: "anticoagulant" }] : []), ...(p.pregnant ? [{ kind: "PREGNANCY" as const, text: "pregnant" }] : []),
    ...(p.conditions ?? []).map((text) => ({ kind: "CONDITION" as const, text })), ...(p.medications ?? []).map((text) => ({ kind: "MEDICATION" as const, text }))];
}
export const DOB_PRECISIONS = ["DAY", "MONTH", "YEAR", "ESTIMATED"] as const;
export type DobPrecision = (typeof DOB_PRECISIONS)[number];
const pad2 = (n: number) => String(n).padStart(2, "0");
/** What is stored when only the month or the year is known: its first day, always read together with the precision. */
export const storedDob = (dob: string, precision: DobPrecision): string => (precision === "MONTH" ? `${dob.slice(0, 7)}-01` : precision === "YEAR" ? `${dob.slice(0, 4)}-01-01` : dob);
/** An estimated age in whole years, kept as the date that many years before the day it was estimated. */
export const dobFromAge = (years: number, today: string): string => `${Number(today.slice(0, 4)) - years}-${today.slice(5, 7)}-${today.slice(5, 7) === "02" && today.slice(8, 10) === "29" ? "28" : today.slice(8, 10)}`;
/** The latest date of birth consistent with what is known: age limits that protect a minor are checked against it. An estimate allows one year younger. */
export function latestDob(dob: string, precision: DobPrecision): string {
  const y = Number(dob.slice(0, 4)), m = Number(dob.slice(5, 7));
  if (precision === "MONTH") return `${dob.slice(0, 7)}-${pad2(new Date(Date.UTC(y, m, 0)).getUTCDate())}`;
  if (precision === "YEAR") return `${y}-12-31`;
  if (precision === "ESTIMATED") return `${y + 1}-${dob.slice(5, 7) === "02" ? "02-28" : dob.slice(5, 10)}`;
  return dob;
}

export function ageYearsAt(dob: string, now: string): number {
  const d = new Date(dob), n = new Date(now); let a = n.getUTCFullYear() - d.getUTCFullYear();
  if (n.getUTCMonth() < d.getUTCMonth() || (n.getUTCMonth() === d.getUTCMonth() && n.getUTCDate() < d.getUTCDate())) a--;
  return a;
}
export function checkTeeth(teeth: unknown): number[] {
  if (!Array.isArray(teeth) || teeth.length > 32) throw new DomainError("BAD_REQUEST", "teeth is a list of up to 32 tooth numbers");
  for (const t of teeth) if (!Number.isInteger(t) || !isTooth(t)) throw new DomainError("BAD_REQUEST", `${String(t)} is not a tooth number`);
  return teeth as number[];
}
/** What a patient sees of a plan: no internal notes, no history, no keys. Money is shown only when the organisation priced every item. */
export interface PatientPlanView { id: string; version: number; state: string; phases: { phase: number; items: { id: string; procedureCode: string; tooth?: number; surfaces?: string[]; status: string; sessionsPlanned: number; sessionsDone: number; priceMinor: number | null }[] }[]; totalMinor: number | null; currency: string }
export function patientPlanView(p: { id: string; version: number; clinical: { state: string }; items: { id: string; procedureCode: string; tooth?: number; surfaces?: string[]; status: string; sessionsPlanned: number; sessionsDone: number; phase: number }[] }, prices: { currency: string; pricesMinor: Record<string, number> }, lockedPriceMinor: Record<string, number> = {}): PatientPlanView {
  const phases = new Map<number, PatientPlanView["phases"][number]["items"]>(); let total = 0, complete = true;
  for (const it of p.items.filter((i) => i.status !== "CANCELLED")) {
    const price = Number.isInteger(lockedPriceMinor[it.id]) ? (lockedPriceMinor[it.id] as number) : Number.isInteger(prices.pricesMinor[it.procedureCode]) ? (prices.pricesMinor[it.procedureCode] as number) : null; if (price === null) complete = false; else total += price;
    const arr = phases.get(it.phase) ?? []; arr.push({ id: it.id, procedureCode: it.procedureCode, ...(it.tooth !== undefined ? { tooth: it.tooth } : {}), ...(it.surfaces ? { surfaces: it.surfaces } : {}), status: it.status, sessionsPlanned: it.sessionsPlanned, sessionsDone: it.sessionsDone, priceMinor: price }); phases.set(it.phase, arr);
  }
  return { id: p.id, version: p.version, state: p.clinical.state, phases: [...phases.entries()].sort((a, b) => a[0] - b[0]).map(([phase, items]) => ({ phase, items })), totalMinor: complete ? total : null, currency: prices.currency };
}
