// In-app Help (KFB guide viewer): the bundled guides match the articles and the pinned @kiorly/ui-components, every locale is present, the role filter is right,
// links are in-app only, and the Help strings exist in all four languages. No browser, no database.
import test from "node:test";
import assert from "node:assert/strict";
import { execFileSync } from "node:child_process";
import { readFileSync } from "node:fs";
import { join } from "node:path";
import { pathToFileURL } from "node:url";

const ROOT = join(import.meta.dirname, "..");
const PUB = join(ROOT, "apps/dental-web/public");
type G = { guideId: string; personas: string[]; deepLink?: string };
const core = (await import(pathToFileURL(join(PUB, "guides/guides-core.js")).href)) as {
  guidesForPersonas(g: G[], p: string[] | null): G[]; searchGuides(g: G[], q: string, l: string): G[]; toGuideLocale(l: string): string; isRtlGuideLocale(l: string): boolean;
  safeDeepLink(l: string): string | null; inlineSegments(t: string): Array<{ text: string; bold: boolean }>;
};
const { personasForMe } = (await import(pathToFileURL(join(PUB, "js/help-personas.js")).href)) as { personasForMe: (me: unknown) => string[] | null };
const bundle = JSON.parse(readFileSync(join(PUB, "guides/guides.json"), "utf8")) as { source: string; guides: Array<{ guideId: string; personas: string[]; deepLink?: string; locales: Record<string, { title: string; steps: unknown[] }> }> };

test("the committed bundle is exactly what the pinned package and the articles produce", () => {
  execFileSync(process.execPath, [join(ROOT, "tools/guides/bundle.mjs"), "--check"], { stdio: "pipe" });
  assert.match(bundle.source, /^@kiorly\/ui-components 0\.10\.1$/);
});

test("guides are bundled (count > 0, only articles/) in ar, en, fr and es, each with steps", () => {
  assert.ok(bundle.guides.length > 0, "no guide bundled");
  assert.equal(bundle.guides.length, 12);
  for (const g of bundle.guides) for (const l of ["ar", "en", "fr", "es"]) { const b = g.locales[l]; assert.ok(b && b.title && b.steps.length > 0, `${g.guideId}/${l}`); }
  assert.ok(!bundle.guides.some((g) => /report|coverage|gap/i.test(g.guideId)), "non-article markdown must not be bundled");
});

test("role filter: each Dental role sees its own guides, the administrator sees all, nobody gets an empty Help", () => {
  const ids = (p: string[] | null) => core.guidesForPersonas(bundle.guides, p).map((g) => g.guideId);
  assert.equal(personasForMe({ user: { role: "ADMIN" }, permissions: ["dental.view", "dental.admin", "dental.billing.view"] }), null);
  assert.equal(ids(null).length, bundle.guides.length);
  assert.deepEqual(personasForMe({ user: { role: "DENTIST" }, permissions: ["dental.view", "dental.chart"] }), ["dentist"]);
  assert.deepEqual(personasForMe({ user: { role: "FRONTDESK" }, permissions: ["dental.view"] }), ["coordinator"]);
  assert.deepEqual(personasForMe({ user: { role: "BILLING" }, permissions: ["dental.view"] }), ["billing"]);
  for (const [role, persona] of [["DENTIST", "dentist"], ["HYGIENIST", "hygienist"], ["ASSISTANT", "assistant"], ["FRONTDESK", "coordinator"], ["BILLING", "billing"]] as const) {
    const mine = core.guidesForPersonas(bundle.guides, personasForMe({ user: { role }, permissions: ["dental.view"] }));
    assert.ok(mine.length > 0, role); assert.ok(mine.every((g) => g.personas.includes(persona)), role);
    assert.ok(mine.length <= bundle.guides.length);
  }
  assert.ok(ids(["billing"]).length < ids(null).length, "the filter really narrows");
  // a custom Passport grant that matches no named role is mapped from its permissions
  assert.deepEqual(personasForMe({ user: { role: "STAFF" }, permissions: ["dental.view", "dental.billing.view"] }), ["billing"]);
  assert.deepEqual(personasForMe({ user: { role: "STAFF" }, permissions: ["dental.view"] }), []);
});

test("localized condition markers are parsed by the package (no raw markup in any locale) and conditions are not shown raw", async () => {
  for (const g of bundle.guides) for (const [l, b] of Object.entries(g.locales)) for (const st of b.steps as Array<{ text: string; when?: string }>) {
    assert.doesNotMatch(st.text, /_\(|\)_|`/, `${g.guideId}/${l}/${st.text.slice(0, 40)}`);
  }
  assert.ok(bundle.guides.some((g) => (g.locales.ar!.steps as Array<{ when?: string }>).some((st) => st.when)), "ar conditions are recognised");
  assert.doesNotMatch(readFileSync(join(PUB, "js/views/help.js"), "utf8"), /\.when\b[^/\n]*kui-guides__when|kui-guides__when/, "raw condition tokens are not rendered");
});

test("every guide opens a real in-app screen", () => {
  const routes = new Set(["/billing", "/schedule", "/lab", "/patients"]);
  for (const g of bundle.guides) { assert.ok(g.deepLink && core.safeDeepLink(g.deepLink), g.guideId); assert.ok(routes.has(g.deepLink!), `${g.guideId} ${g.deepLink}`); }
  const main = readFileSync(join(PUB, "js/main.js"), "utf8"); for (const r of routes) assert.match(main, new RegExp(`\\["${r.slice(1)}"`), r);
});

test("search, locale fallback, in-app links only and no markup injection", () => {
  const g = bundle.guides;
  assert.ok(core.searchGuides(g, "billing", "en").length > 0);
  assert.equal(core.searchGuides(g, "zzzzqqqq", "en").length, 0);
  assert.equal(core.toGuideLocale("ar-EG"), "ar"); assert.equal(core.toGuideLocale("de"), "en"); assert.equal(core.isRtlGuideLocale("ar"), true); assert.equal(core.isRtlGuideLocale("fr"), false);
  for (const bad of ["https://x.test", "//x.test", "javascript:alert(1)", "\\x", ""]) assert.equal(core.safeDeepLink(bad), null, bad);
  assert.equal(core.safeDeepLink("/patients"), "/patients");
  for (const x of bundle.guides) if (x.deepLink) assert.ok(core.safeDeepLink(x.deepLink), `${x.guideId} link`);
  assert.deepEqual(core.inlineSegments("Select **Billing**."), [{ text: "Select ", bold: false }, { text: "Billing", bold: true }, { text: ".", bold: false }]);
});

test("the Help screen is wired: nav entry, route module, lazy bundle, strings in four languages, no inline style or script", async () => {
  const main = readFileSync(join(PUB, "js/main.js"), "utf8");
  assert.match(main, /\["help", "help", "dental\.view"\]/); assert.match(main, /"chairside", "help"\]/);
  const view = readFileSync(join(PUB, "js/views/help.js"), "utf8");
  assert.match(view, /route\("help"/); assert.doesNotMatch(view, /innerHTML|style=|setAttribute\("style"/);
  const keys = [...new Set([...view.matchAll(/\bt\("((?:nav\.help|help\.[A-Za-z]+))"/g)].map((m) => m[1]))]; assert.ok(keys.length >= 8);
  const dict = (await import(pathToFileURL(join(PUB, "js/dict.js")).href)) as { ROWS: [string, string, string][] };
  const fr = (await import(pathToFileURL(join(PUB, "js/dict-fr.js")).href)) as { ROWS_FR: [string, string][] }; const es = (await import(pathToFileURL(join(PUB, "js/dict-es.js")).href)) as { ROWS_ES: [string, string][] };
  for (const k of keys) { const r = dict.ROWS.find((x) => x[0] === k); assert.ok(r && r[1] && r[2], k); assert.ok(fr.ROWS_FR.some((x) => x[0] === k && x[1]), `fr ${k}`); assert.ok(es.ROWS_ES.some((x) => x[0] === k && x[1]), `es ${k}`); }
  assert.doesNotMatch(readFileSync(join(PUB, "index.html"), "utf8"), /guides\.css|guides-core/, "the guide files load on demand, not in the initial page");
});
