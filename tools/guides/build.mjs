#!/usr/bin/env node
// KFB visual-guides builder. Reads docs/guides/<product>/source/tasks/*.json (authoring source), validates every cited control against the shipped
// locale resources and source code, and writes: articles (ar/en/fr/es markdown), compiled guide JSON, the feature-to-guide matrix and a coverage report.
// Usage: node tools/guides/build.mjs [--check]   (--check validates only and exits 1 on any error). Dependency free. Deterministic output.
import { readFileSync, writeFileSync, readdirSync, mkdirSync, existsSync, rmSync } from "node:fs";
import { join, dirname } from "node:path";
import { fileURLToPath, pathToFileURL } from "node:url";
import { execSync } from "node:child_process";
const ROOT = join(dirname(fileURLToPath(import.meta.url)), "..", "..");
const PRODUCT = existsSync(join(ROOT, "apps/dental-web")) ? "dental" : "pharmacy";
const GDIR = join(ROOT, PRODUCT === "dental" ? "docs/guides/dental" : "Docs/guides/pharmacy");
const LOCALES = ["en", "ar", "fr", "es"];
const CHECK = process.argv.includes("--check");
const errors = [], warns = [];
const err = (m) => errors.push(m);
const read = (p) => readFileSync(join(ROOT, p), "utf8");

// ------------------------------------------------------------------------------------------------ label adapters: the SHIPPED text per locale
async function loadLabels() {
  const L = { en: {}, ar: {}, fr: {}, es: {} }; const held = { fr: new Set(), es: new Set() }; const meta = {};
  if (PRODUCT === "dental") {
    const base = join(ROOT, "apps/dental-web/public/js");
    const d = await import(pathToFileURL(join(base, "dict.js")).href);
    for (const [k, en, ar] of d.ROWS) { L.en[k] = en; L.ar[k] = ar; }
    for (const id of ["fr", "es"]) { const m = await import(pathToFileURL(join(base, `dict-${id}.js`)).href); const up = id.toUpperCase(); meta[id] = m.REVIEW_STATUS; held[id] = new Set(m[`HELD_${up}`]); for (const [k, v] of m[`ROWS_${up}`]) L[id][k] = v; }
  } else {
    const flat = (o, p = "", out = {}) => { for (const [k, v] of Object.entries(o)) typeof v === "string" ? (out[p + k] = v) : flat(v, `${p}${k}.`, out); return out; };
    const base = join(ROOT, "apps/web/src/locales");
    for (const l of LOCALES) L[l] = flat(JSON.parse(readFileSync(join(base, `${l}.json`), "utf8")));
    const crit = await import(pathToFileURL(join(ROOT, "apps/web/src/lib/i18n-critical.ts")).href);
    for (const id of ["fr", "es"]) { for (const k of Object.keys(L[id])) if (crit.isCriticalKey(k)) held[id].add(k); meta[id] = "MACHINE_DRAFT"; }
  }
  return { L, held, meta };
}
// What the person actually sees in locale `loc`: fr/es fall back to English for held (clinical, consent, financial) keys, as the apps do.
function shown({ L, held }, loc, key) {
  if (loc === "en" || loc === "ar") return { text: L[loc][key] ?? null, state: "SHIPPED" };
  if (held[loc].has(key) || !L[loc][key]) return { text: L.en[key] ?? null, state: L.en[key] ? "SERVED_ENGLISH_FALLBACK" : "MISSING" };
  return { text: L[loc][key], state: "MACHINE_DRAFT" };
}

// ------------------------------------------------------------------------------------------------ source presence checks
const cache = new Map(); const src = (p) => (cache.has(p) ? cache.get(p) : (cache.set(p, existsSync(join(ROOT, p)) ? read(p) : null), cache.get(p)));
const keyInSource = (text, key) => text.includes(`"${key}"`) || text.includes(`'${key}'`) || text.includes(`\`${key}\``) || (key.includes(".") && text.includes(`\`${key.slice(0, key.lastIndexOf(".") + 1)}\${`));
const allSrc = () => { const base = PRODUCT === "dental" ? ["apps/dental-api/src", "apps/dental-web/public/js"] : ["apps/api/src", "apps/web/src"]; const out = []; const walk = (d) => { for (const f of readdirSync(join(ROOT, d), { withFileTypes: true })) { const p = `${d}/${f.name}`; if (f.isDirectory()) walk(p); else if (/\.(ts|tsx|js)$/.test(f.name) && !f.name.includes(".test.")) out.push(p); } }; base.forEach(walk); return out; };
let bigSrc = null; const codeHas = (s) => { bigSrc ??= allSrc().map(src).join("\n"); return bigSrc.includes(`"${s}"`) || bigSrc.includes(`'${s}'`); };

// ------------------------------------------------------------------------------------------------ rendering
const H = JSON.parse(read(`${PRODUCT === "dental" ? "docs" : "Docs"}/guides/${PRODUCT}/source/ui-strings.json`));
const verb = (loc, a) => H.verbs[a][loc];
const pred = (w = []) => w.map((x) => x).join(" AND ");
const holds = (step, ctx) => (step.w ?? []).every((t) => (t.startsWith("perm:") ? ctx.perms.has(t.slice(5)) : t.startsWith("!perm:") ? !ctx.perms.has(t.slice(6)) : t.startsWith("flag:") ? ctx.flags.has(t.slice(5)) : t.startsWith("!flag:") ? !ctx.flags.has(t.slice(6)) : t.startsWith("ent:") ? ctx.ents.has(t.slice(4)) : t.startsWith("state:") ? (ctx.anyState || ctx.states.has(t.slice(6))) : t.startsWith("!state:") ? (ctx.anyState || !ctx.states.has(t.slice(7))) : true)) && (!step.wAny || step.wAny.some((t) => ctx.perms.has(t.slice(5))));
export const renderSteps = (task, ctx) => task.steps.filter((s) => holds(s, ctx)).map((s, i) => ({ ...s, num: i + 1 })); // inapplicable steps drop; numbering stays gapless
const b = (s) => `**${s}**`;
function stepText(labels, loc, s) {
  const lab = (k) => b(shown(labels, loc, k).text ?? k);
  if (s.a === "text") return ref(labels, loc, s.t[loc]);
  let line = s.ks ? verb(loc, s.a).replace("{x}", s.ks.map(lab).join(" › ")) : verb(loc, s.a).replace("{x}", lab(s.k));
  if (s.n) line += ` ${ref(labels, loc, s.n[loc])}`; return line;
}
const REF = /\{([A-Za-z][A-Za-z0-9_]*(?:\.[A-Za-z0-9_]+)*)\}/g; // {label.key} inside prose = the shipped label of that key, in the reader's language
const ref = (labels, loc, text) => text.replace(REF, (_, k) => b(shown(labels, loc, k).text ?? k));
const needsNative = (task) => ["CLINICAL", "CONSENT", "FINANCIAL"].some((x) => (task.riskTier ?? "").includes(x));

function article(labels, task, loc) {
  const hd = H.headings; const T = (o) => ref(labels, loc, typeof o === "string" ? o : o[loc]);
  const full = { perms: new Set(task.steps.flatMap((s) => (s.w ?? []).filter((x) => x.startsWith("perm:")).map((x) => x.slice(5)))), flags: new Set(task.steps.flatMap((s) => (s.w ?? []).filter((x) => x.startsWith("flag:")).map((x) => x.slice(5)))), ents: new Set(task.steps.flatMap((s) => (s.w ?? []).filter((x) => x.startsWith("ent:")).map((x) => x.slice(4)))), states: new Set(), anyState: true };
  const steps = renderSteps(task, full); const L = [];
  const review = loc === "fr" || loc === "es" ? (needsNative(task) ? "MACHINE_DRAFT, NEEDS_NATIVE_REVIEW" : "MACHINE_DRAFT") : "SOURCE_AUTHORED";
  L.push(`---`, `guideId: ${task.taskId}`, `product: ${PRODUCT}`, `locale: ${loc}`, `dir: ${loc === "ar" ? "rtl" : "ltr"}`, `status: ${review}`, `riskTier: ${task.riskTier}`, `personas: [${task.personas.join(", ")}]`, `lastVerified: ${H.sourceVersion}`, `---`, ``);
  L.push(`# ${T(task.title)}`, ``);
  L.push(`## 1. ${hd.outcome[loc]}`, ``, `- ${hd.who[loc]}: ${T(task.who)}`, `- ${hd.result[loc]}: ${T(task.result)}`, ``);
  const crumbs = task.start.breadcrumb.map((k) => (k.startsWith("=") ? k.slice(1) : shown(labels, loc, k).text ?? k)).join(" › ");
  L.push(`## 2. ${hd.start[loc]}`, ``, `- ${hd.breadcrumb[loc]}: ${crumbs}`, `- ${hd.shortcut[loc]}: \`${task.start.shortcut}\``, `- ${hd.mobile[loc]}: ${T(task.start.mobile ?? H.desktopOnly)}`, ``);
  L.push(`## 3. ${hd.prereq[loc]}`, ``, ...task.prerequisites.map((p) => `- ${T(p)}`), ``);
  L.push(`## 4. ${hd.steps[loc]}`, ``, ...steps.map((s) => `${s.num}. ${stepText(labels, loc, s)}${(s.w?.length || s.wAny?.length) ? ` _(${hd.appliesWhen[loc]}: \`${[...(s.w ?? []), ...(s.wAny ? [`any(${s.wAny.join(" | ")})`] : [])].join(" AND ")}\`)_` : ""}`), ``);
  L.push(`## 5. ${hd.branches[loc]}`, ``, ...task.branches.map((x) => `- **${T(x.label)}** (\`${x.when}\`): ${T(x.text)}`), ``);
  L.push(`## 6. ${hd.confirm[loc]}`, ``, T(task.confirmation), ``);
  L.push(`## 7. ${hd.undo[loc]}`, ``, ...task.undo.map((x) => `- ${T(x)}`), ``);
  L.push(`## 8. ${hd.errors[loc]}`, ``, `| ${hd.see[loc]} | ${hd.reason[loc]} | ${hd.next[loc]} |`, `|---|---|---|`, ...task.errors.map((e) => `| ${e.seeKey ? b(shown(labels, loc, e.seeKey).text ?? e.seeKey) : T(e.see)} | ${T(e.reason)} | ${T(e.next)} |`), ``);
  L.push(`## 9. ${hd.related[loc]}`, ``, `- ${hd.relatedGuides[loc]}: ${(task.related ?? []).map((r) => `\`${r}\``).join(", ") || "-"}`, ...(task.faq ?? []).map((q) => `- **${T(q.q)}** ${T(q.a)}`), `- ${hd.lastVerified[loc]}: ${H.sourceVersion} (${H.verifiedHow[loc]})`, `- ${hd.feedback[loc]}: ${H.feedback[loc]}`);
  if (loc === "fr" || loc === "es") { const fb = new Set(); for (const s of task.steps) for (const k of s.ks ?? (s.k ? [s.k] : [])) if (shown(labels, loc, k).state === "SERVED_ENGLISH_FALLBACK") fb.add(shown(labels, loc, k).text); if (fb.size) L.push(``, `> ${H.fallbackNote[loc]}: ${[...fb].map((x) => `"${x}"`).join(", ")}`); }
  if (needsNative(task) && (loc === "fr" || loc === "es")) L.push(``, `> ${H.nativeNote[loc]}`);
  return L.join("\n") + "\n";
}

// ------------------------------------------------------------------------------------------------ main
const labels = await loadLabels();
const tdir = join(GDIR, "source/tasks"); const tasks = readdirSync(tdir).filter((f) => f.endsWith(".json")).sort().map((f) => ({ file: f, ...JSON.parse(readFileSync(join(tdir, f), "utf8")) }));
const matrix = []; const seen = new Set();
for (const task of tasks) {
  if (seen.has(task.taskId)) err(`duplicate taskId ${task.taskId}`); seen.add(task.taskId);
  for (const f of task.sources) if (!src(f)) err(`${task.taskId}: source file missing ${f}`);
  const srcText = task.sources.map(src).join("\n"); const ids = new Set();
  for (const loc of LOCALES) for (const sec of ["title", "who", "result", "confirmation"]) if (!task[sec]?.[loc]) err(`${task.taskId}: missing ${sec}.${loc}`);
  for (const sec of ["prerequisites", "branches", "undo", "errors"]) for (const [i, x] of (task[sec] ?? []).entries()) for (const f of ["label", "text", "see", "reason", "next"]) if (x && typeof x === "object" && x[f] && typeof x[f] === "object") for (const loc of LOCALES) if (!x[f][loc]) err(`${task.taskId}: ${sec}[${i}].${f}.${loc} missing`);
  for (const [i, x] of (task.prerequisites ?? []).entries()) for (const loc of LOCALES) if (!x[loc]) err(`${task.taskId}: prerequisites[${i}].${loc} missing`);
  for (const [i, x] of (task.undo ?? []).entries()) for (const loc of LOCALES) if (!x[loc]) err(`${task.taskId}: undo[${i}].${loc} missing`);
  { const prose = JSON.stringify([task.who, task.result, task.confirmation, task.prerequisites, task.branches, task.undo, task.errors, task.faq, task.steps.map((x) => [x.n, x.t])]); for (const m of prose.matchAll(REF)) { const k = m[1]; if (!labels.L.en[k]) err(`${task.taskId}: prose ref {${k}} has no label`); else if (!keyInSource(srcText, k)) err(`${task.taskId}: prose ref {${k}} not referenced in cited sources`); } }
  for (const s of task.steps) {
    if (ids.has(s.id)) err(`${task.taskId}: duplicate step id ${s.id}`); ids.add(s.id);
    if (s.a === "text") { for (const loc of LOCALES) if (!s.t?.[loc]) err(`${task.taskId}/${s.id}: text.${loc} missing`); }
    else for (const k of s.ks ?? [s.k]) {
      if (!k) { err(`${task.taskId}/${s.id}: no label key`); continue; }
      for (const loc of ["en", "ar"]) if (!labels.L[loc][k]) err(`${task.taskId}/${s.id}: label key ${k} has no ${loc} resource`);
      for (const loc of ["fr", "es"]) if (shown(labels, loc, k).state === "MISSING") err(`${task.taskId}/${s.id}: label key ${k} missing in ${loc} and en`);
      if (!keyInSource(srcText, k)) err(`${task.taskId}/${s.id}: control label key ${k} is not referenced in the cited source files (invented control?)`);
    }
    if (s.n) for (const loc of LOCALES) if (!s.n[loc]) err(`${task.taskId}/${s.id}: note.${loc} missing`);
    for (const w of [...(s.w ?? []), ...(s.wAny ?? [])]) { const m = /^!?(perm|flag|ent|state):(.+)$/.exec(w); if (!m) err(`${task.taskId}/${s.id}: bad predicate ${w}`); else if (m[1] !== "state" && !codeHas(m[2])) err(`${task.taskId}/${s.id}: ${m[1]} ${m[2]} not found in product code`); }
  }
  for (const e of task.errors ?? []) if (e.seeKey) { for (const loc of ["en", "ar"]) if (!labels.L[loc][e.seeKey]) err(`${task.taskId}: error key ${e.seeKey} missing ${loc}`); }
  for (const k of task.start.breadcrumb) if (!k.startsWith("=") && !labels.L.en[k]) err(`${task.taskId}: breadcrumb key ${k} missing`);
  for (const r of task.related ?? []) if (!tasks.some((x) => x.taskId === r)) err(`${task.taskId}: related ${r} unknown`);
  // matrix rows: one per control step
  for (const s of task.steps) if (s.a !== "text") for (const k of s.ks ?? [s.k]) matrix.push({
    product: PRODUCT, module: task.module, featureId: `${task.module}.${k}`, taskId: task.taskId, route: task.start.shortcut, actionType: s.a, preconditions: task.prerequisites.map((p) => p.en),
    persona: task.personas, permissionPredicate: (s.w ?? []).concat(s.wAny ? [`any(${s.wAny.join("|")})`] : []).filter((x) => !x.startsWith("flag:") && !x.startsWith("ent:") && !x.startsWith("state:")).join(" AND ") || task.basePerm || null,
    plan: task.plan ?? null, orgBranchConstraints: task.constraints ?? null, gates: (s.w ?? []).filter((x) => /^!?(flag|ent):/.test(x)), device: task.device ?? "WEB_DESKTOP_AND_TOUCH", locales: LOCALES, riskTier: task.riskTier,
    guideId: task.taskId, stepId: s.id, deepLink: task.start.shortcut, screenshotIds: (task.screenshots ?? {})[s.id] ?? [], contentOwner: H.contentOwner, sourceVersion: H.sourceVersion, lastVerifiedResult: (task.screenshots && (task.screenshots[s.id] ?? []).length) ? "CODE_VERIFIED+LOCAL_CAPTURE" : "CODE_VERIFIED_STATIC", labelKey: k, sourceFiles: task.sources });
}
if (errors.length) { console.error(`FAIL ${errors.length} error(s)\n` + errors.map((e) => " - " + e).join("\n")); process.exit(1); }
console.log(`OK ${tasks.length} tasks, ${matrix.length} matrix rows`);
if (CHECK) process.exit(0);

// ------------------------------------------------------------------------------------------------ outputs
for (const loc of LOCALES) { const d = join(GDIR, "articles", loc); rmSync(d, { recursive: true, force: true }); mkdirSync(d, { recursive: true }); for (const t of tasks) writeFileSync(join(d, `${t.taskId}.md`), article(labels, t, loc)); }
mkdirSync(join(GDIR, "compiled"), { recursive: true });
for (const t of tasks) { const o = { guideId: t.taskId, product: PRODUCT, module: t.module, personas: t.personas, riskTier: t.riskTier, start: t.start, steps: t.steps.map((s) => ({ id: s.id, action: s.a, labelKey: s.k ?? null, labelKeys: s.ks ?? null, when: s.w ?? [], whenAny: s.wAny ?? [], labels: Object.fromEntries(LOCALES.map((l) => [l, s.a === "text" ? s.t[l] : (s.ks ?? [s.k]).map((k) => shown(labels, l, k).text)])), labelState: Object.fromEntries(["fr", "es"].map((l) => [l, s.a === "text" ? "AUTHORED" : (s.ks ?? [s.k]).map((k) => shown(labels, l, k).state)])) })), screenshots: t.screenshots ?? {} }; writeFileSync(join(GDIR, "compiled", `${t.taskId}.json`), JSON.stringify(o, null, 1) + "\n"); }
writeFileSync(join(GDIR, "matrix.json"), JSON.stringify(matrix, null, 1) + "\n");
const cols = ["product", "module", "featureId", "taskId", "route", "actionType", "persona", "permissionPredicate", "plan", "gates", "device", "riskTier", "guideId", "stepId", "deepLink", "screenshotIds", "contentOwner", "sourceVersion", "lastVerifiedResult"];
const csv = (v) => `"${(Array.isArray(v) ? v.join("|") : String(v ?? "")).replaceAll('"', '""')}"`;
writeFileSync(join(GDIR, "matrix.csv"), [cols.join(","), ...matrix.map((r) => cols.map((c) => csv(r[c])).join(","))].join("\n") + "\n");

// role views: one index per persona; the gate is the permission KEYS used by the steps, never the role name
{ const byP = {}; for (const t of tasks) for (const p of t.personas) (byP[p] ??= []).push(t);
  const md = [`# Role views: ${PRODUCT}`, ``, `Persona names group guides for reading. Visibility in the app is decided by permission keys (second column), never by role name.`, ``];
  for (const [p, ts] of Object.entries(byP).sort()) { md.push(`## ${p}`, ``, `| Guide | Title (en) | Base permission | Risk tier |`, `|---|---|---|---|`, ...ts.map((t) => `| ${t.taskId} | ${t.title.en} | ${t.basePerm ?? "-"} | ${t.riskTier} |`), ``); }
  writeFileSync(join(GDIR, "role-views.md"), md.join("\n")); }
// coverage against the code-derived inventory
const inv = JSON.parse(readFileSync(join(GDIR, "inventory.json"), "utf8")); const scope = JSON.parse(read(`${PRODUCT === "dental" ? "docs" : "Docs"}/guides/${PRODUCT}/source/scope.json`));
const covered = new Set(matrix.map((m) => `${m.labelKey}`)); const byFileKey = new Set(matrix.flatMap((m) => m.sourceFiles.map((f) => `${f}::${m.labelKey}`)));
const disp = (r) => { if (byFileKey.has(`${r.file}::${r.labelKey}`)) return ["COVERED", "guide step"]; if (covered.has(r.labelKey)) return ["COVERED", "same control label referenced by a guide step (shared dialog)"]; for (const s of scope.dispositions) if (r.file.includes(s.match)) return [s.status, s.reason]; return ["NOT_YET_AUTHORED", "no guide step references this control"]; };
const rows = inv.actionRows.map((r) => ({ ...r, disposition: disp(r) })); const tally = {}; for (const r of rows) tally[r.disposition[0]] = (tally[r.disposition[0]] ?? 0) + 1;
const byMod = {}; for (const r of rows) { const m = r.file.split("/").pop(); byMod[m] ??= {}; byMod[m][r.disposition[0]] = (byMod[m][r.disposition[0]] ?? 0) + 1; }
const label = (loc) => { let served = 0, fb = 0, total = 0; for (const m of new Set(matrix.map((x) => x.labelKey))) { total++; const s = shown(labels, loc, m); if (s.state === "SERVED_ENGLISH_FALLBACK") fb++; else served++; } return { total, served, fb }; };
const cov = { product: PRODUCT, sourceVersion: H.sourceVersion, denominator: { inventoryActionRows: inv.actionRows.length, navEntries: inv.nav?.length ?? inv.nav.length, apiRoutes: inv.apiRouteCountHttpTs ?? null }, controlRowsInGuides: matrix.length, distinctControlLabels: new Set(matrix.map((x) => x.labelKey)).size, tasks: tasks.length, byDisposition: tally, perFile: byMod,
  perLocale: Object.fromEntries(LOCALES.map((l) => [l, { articles: tasks.length, ...label(l), status: l === "fr" || l === "es" ? "MACHINE_DRAFT" : "SOURCE_AUTHORED" }])), perSurface: scope.surfaces, uncovered: rows.filter((r) => r.disposition[0] !== "COVERED").map((r) => `${r.file}:${r.line} ${r.labelKey} [${r.disposition[0]}]`) };
writeFileSync(join(GDIR, "coverage.json"), JSON.stringify(cov, null, 1) + "\n");
const md = [`# Coverage report: Kiorly ${PRODUCT === "dental" ? "Dental" : "Pharmacy"} visual guides`, ``, `Source version: ${H.sourceVersion}. Generated by tools/guides/build.mjs from code; the denominator comes from tools/guides/inventory.mjs, independent of the guides.`, ``, `## Denominator and result`, ``, `- Control rows found in code (buttons, links, dialog titles): ${inv.actionRows.length}`, `- Navigation entries: ${cov.denominator.navEntries}`, `- Guides (tasks): ${tasks.length}; control rows cited by steps: ${matrix.length} (${cov.distinctControlLabels} distinct labels)`, ...Object.entries(tally).map(([k, v]) => `- ${k}: ${v} (${((v / inv.actionRows.length) * 100).toFixed(1)}%)`), ``, `Nothing failing is excluded: every inventory row is in exactly one disposition. NOT_YET_AUTHORED rows are the open backlog.`, ``, `## Product x locale`, ``, `| Locale | Articles | Status | Distinct control labels | Served in the locale | Served as English fallback (held for native review) |`, `|---|---|---|---|---|---|`, ...LOCALES.map((l) => { const p = cov.perLocale[l]; return `| ${l} | ${p.articles} | ${p.status} | ${p.total} | ${p.served} | ${p.fb} |`; }), ``, `## Product x surface`, ``, `| Surface | Result | Note |`, `|---|---|---|`, ...scope.surfaces.map((s) => `| ${s.surface} | ${s.result} | ${s.note} |`), ``, `## By screen file`, ``, `| File | ${["COVERED", "NOT_YET_AUTHORED", ...new Set(scope.dispositions.map((d) => d.status))].filter((x, i, a) => a.indexOf(x) === i).join(" | ")} |`, `|---|${"---|".repeat(1 + new Set(["NOT_YET_AUTHORED", ...scope.dispositions.map((d) => d.status)]).size)}`];
const statuses = ["COVERED", ...[...new Set(["NOT_YET_AUTHORED", ...scope.dispositions.map((d) => d.status)])]];
md.splice(md.length - 2, 2, `| File | ${statuses.join(" | ")} |`, `|---|${statuses.map(() => "---").join("|")}|`);
for (const [f, c] of Object.entries(byMod).sort()) md.push(`| ${f} | ${statuses.map((s) => c[s] ?? 0).join(" | ")} |`);
writeFileSync(join(GDIR, "coverage.md"), md.join("\n") + "\n");
console.log(JSON.stringify({ tally, tasks: tasks.length }));
