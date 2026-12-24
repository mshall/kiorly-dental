// KIORLY_I18N_FR_ES, W2-DN-WEB and W2-DN-API: the Dental staff web speaks Arabic, English, French and Spanish through the shared contract (@kiorly/contracts/i18n).
// No database: it reads the web sources and catalogues, and runs locale.js and i18n.js against the real contract installed in this repository.
import { test } from "node:test";
import assert from "node:assert/strict";
import { createHash } from "node:crypto";
import { cpSync, mkdirSync, mkdtempSync, readFileSync, readdirSync, statSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { pathToFileURL } from "node:url";
import { buildCoverageRows, localeSupportFromFlags, DEFAULT_SUPPORT, formatMinorUnits, parseFormattedMinorUnits } from "@kiorly/contracts/i18n";
import { docLabels, docDir, DOC_ES, DOC_FR, DOC_LABELS_APPROVED } from "../apps/dental-api/src/documents-i18n.ts";

const ROOT = join(import.meta.dirname, "..");
const WEB = join(ROOT, "apps/dental-web/public");
const JS = join(WEB, "js");
const sha = (s: string) => createHash("sha256").update(s).digest("hex");
type Row = [string, string, string];

const { ROWS } = (await import(pathToFileURL(join(JS, "dict.js")).href)) as { ROWS: Row[] };
const FR = (await import(pathToFileURL(join(JS, "dict-fr.js")).href)) as { ROWS_FR: [string, string][]; HELD_FR: string[]; REVIEW_STATUS: string };
const ES = (await import(pathToFileURL(join(JS, "dict-es.js")).href)) as { ROWS_ES: [string, string][]; HELD_ES: string[]; REVIEW_STATUS: string };
const en = Object.fromEntries(ROWS.map((r) => [r[0], r[1]])), ar = Object.fromEntries(ROWS.map((r) => [r[0], r[2]]));
const fr = Object.fromEntries(FR.ROWS_FR), es = Object.fromEntries(ES.ROWS_ES);

test("the Arabic and English ROWS are unchanged by this work (hash pinned from origin/main of 16 Dec 2026, re-pinned 20 Dec 2026 for the legacy-brand rename, text only; re-pinned 23 Dec 2026 for the one added key nav.myWebsite; re-pinned 24 Dec 2026 for the eleven added Help keys nav.help and help.*)", () => {
  assert.equal(ROWS.length, 1430);
  assert.ok(ROWS.every((r) => Array.isArray(r) && r.length === 3), "the [key, en, ar] tuple is not reshaped");
  const canonical = JSON.stringify([...ROWS].sort((a, b) => (a[0] < b[0] ? -1 : 1)));
  assert.equal(sha(canonical), "c9806c1d9d771c7de12324bd297783237c10032dfae0aa07f66d179cbb40f7c8");
});

test("coverage matrix: French and Spanish cover every key, no blank, no placeholder or plural gap, MACHINE_DRAFT", () => {
  const rows = buildCoverageRows([{ id: "dental-web:ROWS", repo: "kiorly-dental", sourceLocale: "en", catalogues: { en, ar, fr, es },
    // shared on purpose: brand and standard names, cognates, codes and units
    doNotTranslate: ["Service", "Consultation", "Actions", "Dental", "Kiorly Dental", "No", "Type", "Note", "Date", "Patient", "Version", "Total", "Patients", "Allergies", "Notes", "Material", "FDI", "Universal", "Palmer", "Composite", "Zirconia", "Plaque", "Furcation", "Plan", "Phase", "Quadrant", "Diagnostic", "Periodontal", "Implant", "Plan (P)", "Addendum", "Photo", "Document", "Periapical", "CBCT", "Signature", "Dose", "Instructions", "Canal", "Minutes", "Kiorly Pay", "Bridge", "Inlay", "Onlay", "Cycles", "General", "Kiorly", "Autoclave", "Action", "Structure", "Maintenance", "Stock", "patient", "Code", "Urgent", "Routine", "Source", "Lot", "{n} min", "min"] }] as never);
  for (const r of rows.filter((x) => x.locale === "fr" || x.locale === "es")) {
    assert.equal(r.missing, 0, `${r.locale} missing`); assert.equal(r.extra, 0, `${r.locale} extra`); assert.equal(r.empty, 0, `${r.locale} empty`);
    assert.equal(r.placeholderMismatch, 0, `${r.locale} placeholders`); assert.equal(r.pluralIncomplete, 0, `${r.locale} plurals`); assert.equal(r.review, "MACHINE_DRAFT");
  }
  assert.equal(FR.REVIEW_STATUS, "MACHINE_DRAFT"); assert.equal(ES.REVIEW_STATUS, "MACHINE_DRAFT");
  assert.equal(FR.ROWS_FR.length, 1430); assert.equal(ES.ROWS_ES.length, 1430);
  const keys = ROWS.map((r) => r[0]).sort(); assert.deepEqual(FR.ROWS_FR.map((r) => r[0]).sort(), keys); assert.deepEqual(ES.ROWS_ES.map((r) => r[0]).sort(), keys);
});

test("French and Spanish are not English copies: every long string is translated", () => {
  const brand = new Set(["Kiorly Dental", "Kiorly Pay"]);
  const same = ROWS.filter(([k, e]) => e.length > 14 && !brand.has(e) && (fr[k] === e || es[k] === e)).map((r) => r[0]);
  assert.deepEqual(same, []);
  for (const [k, e] of ROWS) for (const c of [fr, es]) assert.equal([...e.matchAll(/\{(\w+)\}/g)].map((m) => m[1]).sort().join(), [...c[k]!.matchAll(/\{(\w+)\}/g)].map((m) => m[1]).sort().join(), k);
});

test("glossary terms are exact, and the product names stay as written", () => {
  const g = JSON.parse(readFileSync(new URL("./fixtures/i18n-glossary.json", import.meta.url), "utf8").toString()) as { terms: { en: string; fr: string; es: string }[] };
  let n = 0; for (const t of g.terms) for (const [k, e] of ROWS) if (e === t.en) { n++; assert.equal(fr[k], t.fr, k); assert.equal(es[k], t.es, k); }
  assert.ok(n > 5);
  assert.equal(fr.productName, "Kiorly Dental"); assert.equal(es.productName, "Kiorly Dental"); assert.equal(en.productName, "Kiorly Dental");
});

test("clinical, consent, financial and fiscal keys are held, and never served in French or Spanish until natively approved", async () => {
  assert.ok(FR.HELD_FR.length >= 100 && FR.HELD_FR.length === ES.HELD_ES.length);
  for (const k of FR.HELD_FR) assert.ok(k in en, k);
  const i = await i18nModule();
  await i.loc.setRollout({ fr: true, es: true });
  assert.equal(await i.setLang("fr"), true);
  assert.equal(i.t("nav.today"), fr["nav.today"]);          // an ordinary interface key is translated
  for (const k of ["nav.billing", "price", "tab.rx", "alert.allergy"]) { assert.ok(FR.HELD_FR.includes(k), k); assert.equal(i.t(k), en[k], `${k} must show the approved English source`); }
  assert.equal(await i.setLang("ar"), true); assert.equal(i.t("nav.today"), ar["nav.today"]);
  assert.equal(await i.setLang("es"), true); assert.equal(i.t("nav.today"), es["nav.today"]);
  assert.equal(i.t("no.such.key"), "no.such.key"); // a gap is visible, never blank
  assert.equal(i.t("fi.title", {}), i.t("fi.title"));
});

/** The browser modules have no declaration files: only what the tests call. */
type Loc = { setRollout(f?: { fr?: boolean; es?: boolean }): void; selectable(): string[]; autonym(id: string): string; dirOf(id: string): string; initialLang(o: { url?: string; device?: string; system?: string[] }): string; choose(v: string): string | null; legacy(id: string): string; STORAGE_KEY: string };
type I18n = { setLang(l: string): Promise<boolean>; t(k: string, p?: Record<string, unknown>): string; intlLocale(): string };
/** locale.js and i18n.js run against the contract installed in this repository (the same files the server hands to the browser). */
async function i18nModule() {
  const dir = mkdtempSync(join(tmpdir(), "dn-i18n-")); const js = join(dir, "js"); mkdirSync(js);
  for (const f of ["locale.js", "i18n.js", "dict.js", "dict-fr.js", "dict-es.js"]) cpSync(join(JS, f), join(js, f));
  cpSync(join(ROOT, "node_modules/@kiorly/contracts/dist"), join(dir, "kiorly-i18n"), { recursive: true });
  const loc = await import(pathToFileURL(join(js, "locale.js")).href) as unknown as Loc;
  const mod = await import(pathToFileURL(join(js, "i18n.js")).href) as unknown as I18n;
  return { ...mod, loc };
}

test("language transitions: fr and es are refused while OFF, resolved only when ON, URL never persists, Arabic and English as before", async () => {
  const { loc } = await i18nModule();
  loc.setRollout(undefined);
  assert.deepEqual(loc.selectable(), ["ar", "en"]);
  assert.equal(loc.initialLang({ url: "fr", system: ["fr-FR"] }), "en");
  assert.equal(loc.initialLang({ device: "ar" }), "ar"); assert.equal(loc.initialLang({ system: ["ar-EG", "en"] }), "ar");
  assert.equal(loc.choose("fr"), null); assert.equal(loc.choose("es-MX"), null); assert.equal(loc.choose("__proto__"), null);
  loc.setRollout({ fr: true, es: false });
  assert.deepEqual(loc.selectable(), ["ar", "en", "fr"]);
  assert.equal(loc.initialLang({ url: "fr-CA" }), "fr"); assert.equal(loc.initialLang({ url: "es" }), "en");
  loc.setRollout({ fr: true, es: true });
  assert.deepEqual(loc.selectable().map(loc.autonym), ["العربية", "English", "Français", "Español"]); // fixed order, four autonyms
  assert.equal(loc.dirOf("ar"), "rtl"); for (const l of ["en", "fr", "es"]) assert.equal(loc.dirOf(l), "ltr");
  assert.equal(loc.legacy("fr"), "en"); assert.equal(loc.legacy("es"), "en"); assert.equal(loc.legacy("ar"), "ar");
  assert.equal(loc.STORAGE_KEY, "kd_lang");
  loc.setRollout(undefined); assert.deepEqual(loc.selectable(), ["ar", "en"]);
  assert.deepEqual(localeSupportFromFlags(() => false), DEFAULT_SUPPORT);
});

test("money is the same integer in minor units in every language; only the display changes, Western digits", async () => {
  const i = await i18nModule(); i.loc.setRollout({ fr: true, es: true });
  for (const minor of [69_900, 699_000, 2_999_000]) for (const l of ["ar", "en", "fr", "es"] as const) assert.equal(parseFormattedMinorUnits(l, formatMinorUnits(l, { minor })), BigInt(minor), `${l} ${minor}`);
  await i.setLang("fr"); assert.match(new Intl.NumberFormat(i.intlLocale(), { style: "currency", currency: "EGP" }).format(29_990), /29\s?990,00/);
  await i.setLang("es"); assert.match(new Intl.NumberFormat(i.intlLocale(), { style: "currency", currency: "EGP" }).format(29_990), /29\.990,00/);
  await i.setLang("en"); assert.equal(i.intlLocale(), "en-GB");
  await i.setLang("ar"); assert.equal(i.intlLocale(), "ar-EG-u-nu-latn"); // Western digits unless the clinic switches Arabic-Indic on
});

test("the tooth chart is never mirrored and keeps FDI numbering and the patient's right and left in every language", () => {
  const odo = readFileSync(join(JS, "odontogram.js"), "utf8");
  assert.match(odo, /the patient's right is on the viewer's left in every language: the chart itself is never mirrored/);
  assert.match(odo, /side\(250, "chart\.patientRight"/); assert.match(odo, /side\(750, "chart\.patientLeft"/);
  assert.match(odo, /cat\.conditions\[c\]\[legacy\(\)\]/); // condition names come as ar or en; French and Spanish read the English one
  for (const k of ["chart.patientRight", "chart.patientLeft"]) { assert.ok(fr[k] && es[k], k); assert.ok(FR.HELD_FR.length > 0); }
  assert.equal(fr["chart.patientRight"], "Droite du patient"); assert.equal(es["chart.patientLeft"], "Izquierda del paciente");
});

test("no hard-coded two-language selection remains where a language decides a value (the contract and legacy() decide)", () => {
  const files = (d: string): string[] => readdirSync(d).flatMap((f) => (statSync(join(d, f)).isDirectory() ? files(join(d, f)) : f.endsWith(".js") ? [join(d, f)] : []));
  for (const f of files(JS).filter((x) => !/dict|locale\.js|i18n\.js|pay-i18n/.test(x))) {
    const src = readFileSync(f, "utf8");
    assert.doesNotMatch(src, /\.(conditions\[[a-z.A-Z]+\]|labels|label)\[lang\(\)\]/, `${f} indexes a two-language table by lang()`);
    assert.doesNotMatch(src, /document\.documentElement\.lang\]/, `${f} reads the page language as a two-language key`);
  }
  assert.match(readFileSync(join(JS, "pdf.js"), "utf8"), /language: lang\(\)/);
  assert.match(readFileSync(join(JS, "views/fi.js"), "utf8"), /locale: legacy\(\)/);
  const idx = readFileSync(join(WEB, "index.html"), "utf8"); assert.match(idx, /id="langBtn"/);
});

test("pay page: French and Spanish wording exists, is held as financial, shows English until approved; the attempt key is per link, never per language", () => {
  const pay = readFileSync(join(JS, "pay.js"), "utf8");
  assert.match(pay, /PAY_HELD/); assert.match(pay, /mountLanguageMenu/);
  assert.match(pay, /sessionStorage\.setItem\(`kd_pay_\$\{token\.slice\(0, 12\)\}`/);
  assert.doesNotMatch(pay, /attempt\s*=.*lang/);
});

test("pay-by-link wording: every key present in French and Spanish and the English page has it", async () => {
  const p = await import(pathToFileURL(join(JS, "pay-i18n.js")).href) as { PAY_FR: Record<string, string>; PAY_ES: Record<string, string>; PAY_HELD: boolean };
  assert.equal(p.PAY_HELD, true);
  const src = readFileSync(join(JS, "pay.js"), "utf8"); const enKeys = [...(/en: \{([^}]*)\}/.exec(src)![1]!).matchAll(/(\w+):/g)].map((m) => m[1]!).filter((k) => k !== "lang");
  for (const k of enKeys) { assert.ok(p.PAY_FR[k]?.trim(), `fr ${k}`); assert.ok(p.PAY_ES[k]?.trim(), `es ${k}`); }
});

test("documents (API): French and Spanish are accepted, kept in the record, drawn with the approved English labels until natively approved; Arabic is unchanged", () => {
  assert.deepEqual(DOC_LABELS_APPROVED, { fr: false, es: false });
  const base = { en: { ...DOC_FR, invoice: "Invoice" }, ar: { ...DOC_FR, invoice: "فاتورة" } };
  assert.equal(docLabels("fr", base).invoice, "Invoice"); assert.equal(docLabels("es", base).invoice, "Invoice");
  assert.equal(docLabels("ar", base).invoice, "فاتورة"); assert.equal(docLabels("en", base).invoice, "Invoice");
  assert.equal(docDir("ar"), "rtl"); for (const l of ["en", "fr", "es"] as const) assert.equal(docDir(l), "ltr");
  for (const k of Object.keys(DOC_FR)) { assert.ok((DOC_FR as Record<string, string>)[k]?.trim(), k); assert.ok((DOC_ES as Record<string, string>)[k]?.trim(), k); }
  const src = readFileSync(join(ROOT, "apps/dental-api/src/documents.ts"), "utf8");
  assert.match(src, /\["ar", "en", "fr", "es"\]/);
});

/** Routes are registered against `app` but only called per request: an inert stand-in is enough to serve config and static files. */
const stub = (): unknown => new Proxy(function () { /* inert */ }, { get: () => stub() });

test("server: the contract is served from the package, only its two file shapes; the public config reports fr and es OFF by default", async () => {
  const { buildServer } = await import("../apps/dental-api/src/http.ts");
  const staff = { config: async () => ({ passport: { enabled: false }, devLogin: false }) } as never;
  for (const [i18n, expected] of [[undefined, { fr: false, es: false }], [{ fr: true }, { fr: true, es: false }], [{ fr: true, es: true }, { fr: true, es: true }]] as const) {
    const srv = buildServer(stub() as never, {} as never, { staff, ...(i18n ? { i18n } : {}) });
    await new Promise<void>((r) => srv.listen(0, "127.0.0.1", r));
    try {
      const base = `http://127.0.0.1:${(srv.address() as { port: number }).port}`;
      const cfg = await (await fetch(`${base}/v1/auth/config`)).json() as { i18n: unknown; passport: unknown };
      assert.deepEqual(cfg.i18n, expected); assert.ok(cfg.passport);
      const ok = await fetch(`${base}/app/kiorly-i18n/i18n.js`); assert.equal(ok.status, 200); assert.match(ok.headers.get("content-type")!, /javascript/); assert.match(await ok.text(), /localeSupportFromFlags/);
      for (const bad of ["/app/kiorly-i18n/index.js", "/app/kiorly-i18n/evil.js", "/app/kiorly-i18n/chunk-AAAA.js.map", "/app/kiorly-i18n/..%2f..%2fpackage.json"]) assert.equal((await fetch(`${base}${bad}`)).status, 404, bad);
      assert.equal((await fetch(`${base}/app/js/dict-fr.js`)).status, 200);
    } finally { srv.close(); }
  }
});

test("the production web image serves the contract at /app/kiorly-i18n/ (only i18n.js and its chunks) like the API does", () => {
  const d = readFileSync(join(ROOT, "apps/dental-web/Dockerfile"), "utf8");
  assert.match(d, /COPY --from=shared \/i18n \/usr\/share\/nginx\/html\/app\/kiorly-i18n/); assert.match(d, /@kiorly\/contracts\/dist\//);
});
