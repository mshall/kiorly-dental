import { ROWS } from "./dict.js";
import * as LC from "./locale.js";

const EN = {}, AR = {}; for (const [k, en, ar] of ROWS) { EN[k] = en; AR[k] = ar; }
/** French and Spanish: only the approved (not held) translations, loaded on demand from dict-fr.js and dict-es.js; ROWS is never reshaped. Anything missing falls back to English. */
const EXTRA = { fr: null, es: null };
let L = "en"; let arabicDigits = false; const DIG = "٠١٢٣٤٥٦٧٨٩";
export const lang = () => L;
/** Two-language value (ar or en) for APIs and data tables that carry only those; French and Spanish read the English one. */
export const legacy = () => LC.legacy(L);
/** Loads the French or Spanish table. Held keys (clinical, consent, financial, fiscal: not natively approved) are left out, so they resolve to the English source. */
export async function loadExtra(id) {
  if ((id !== "fr" && id !== "es") || EXTRA[id]) return;
  const m = await import(`./dict-${id}.js`); const up = id.toUpperCase(); const held = new Set(m[`HELD_${up}`]);
  const tbl = {}; for (const [k, v] of m[`ROWS_${up}`]) if (!held.has(k) && typeof v === "string" && v.trim()) tbl[k] = v;
  EXTRA[id] = tbl;
}
/** Boot: the server's rollout flags first (public GET /v1/auth/config, 2 s limit; anything unknown keeps French and Spanish OFF), then the saved choice, the URL, the browser. */
export async function bootLang() {
  try { const r = await fetch("/v1/auth/config", { signal: AbortSignal.timeout(2000) }); if (r.ok) LC.setRollout((await r.json()).i18n); } catch { /* Arabic and English only */ }
  const id = LC.initialLang({ device: LC.readDevice(), url: new URLSearchParams(location.search).get("lang"), system: LC.systemLanguages() });
  await loadExtra(id); L = id;
}
export function initLang() { let v = null; try { v = localStorage.getItem("kd_lang"); } catch { /* optional */ } L = v === "ar" || v === "en" ? v : (navigator.language?.startsWith("ar") ? "ar" : "en"); }
/** A person picked a language: stored only when it is selectable now. Returns false when it is not (French or Spanish while their flag is OFF). */
export async function setLang(l) { const c = LC.choose(l); if (!c) return false; await loadExtra(c); L = c; return true; }
/** Key lookup with {placeholders}; a missing key shows the key itself so a gap is visible, never a blank. Fallback chain: language, English, Arabic. */
export function t(key, params) { let s = (L === "ar" ? AR[key] : EXTRA[L]?.[key]) ?? EN[key] ?? AR[key] ?? key; if (params) for (const [k, v] of Object.entries(params)) s = s.replaceAll(`{${k}}`, digits(v)); return s; }
/** Western digits (0-9) everywhere by default, as in the staff app (founder decision, 28 Nov 2026). The clinic can switch Arabic-Indic digits on in Settings. */
export const intlLocale = () => (L === "ar" ? (arabicDigits ? "ar-EG" : "ar-EG-u-nu-latn") : LC.intl(L, "en-GB"));
export const setArabicDigits = (v) => { arabicDigits = !!v; };
export const digits = (v) => (L === "ar" && arabicDigits ? String(v).replace(/[0-9]/g, (d) => DIG[Number(d)]) : String(v));
export function applyI18n() { document.documentElement.lang = L; document.documentElement.dir = LC.dirOf(L); for (const el of document.querySelectorAll("[data-i18n]")) el.textContent = t(el.dataset.i18n); document.querySelector("#themeBtn")?.setAttribute("aria-label", t("theme") === "theme" ? "Theme" : t("theme")); }
export const dictionary = { EN, AR };
