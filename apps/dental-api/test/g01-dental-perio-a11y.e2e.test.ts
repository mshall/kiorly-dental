// G01 lane product-dental (accessible periodontal chart). A real browser on a POPULATED draft chart (the shared axe sweep only reaches the empty state):
// axe-clean (WCAG 2.2 A/AA + best practice) in English and Arabic, light and dark, desktop and phone; every cell has a name; the grid is keyboard-first
// (Enter moves to the next cell, a tooth saves when focus leaves it); the chart region is focusable and named; the save result is announced politely.
// Skipped when Playwright, a browser or axe-core is missing (KX_REQUIRE_BROWSER=1 turns that into a failure), like the other browser tests.
import test, { after, before } from "node:test";
import assert from "node:assert/strict";
import { createRequire } from "node:module";
import { existsSync, readFileSync } from "node:fs";
import { ALL_FLAGS, buildSite, createWorld, ok, who } from "./helpers.ts";
import type { Site, World } from "./helpers.ts";

const here = new URL(".", import.meta.url).pathname; const req = createRequire(here);
const axePath = [process.env.AXE_CORE_PATH ?? "", `${here}../../../node_modules/axe-core/axe.min.js`, `${here}../../../../node_modules/axe-core/axe.min.js`].find((p) => p && existsSync(p));
let pw: any = null; for (const p of ["playwright", `${here}../../../../node_modules/playwright`]) { try { pw = req(p); break; } catch { /* next */ } }
let w: World; let S: Site; let browser: any; let token = ""; let ready = false;

before(async () => {
  if (!pw || !axePath) { if (process.env.KX_REQUIRE_BROWSER) throw new Error("browser tooling missing"); return; }
  try { browser = await pw.chromium.launch(); } catch { if (process.env.KX_REQUIRE_BROWSER) throw new Error("no browser"); return; }
  w = await createWorld(); S = await buildSite(w, { label: "perioa11y", flags: [...ALL_FLAGS] }); const dr = who.dentist(S.orgId);
  ok(await w.call(dr, "POST", "/v1/perio", { perioId: "pa1", patientRef: S.patient }));
  const site = (pd: number, bop = false) => ({ pdMm: pd, recessionMm: 1, bop, plaque: false });
  ok(await w.call(dr, "PUT", "/v1/perio/pa1/teeth/16", { measures: { sites: { DB: site(3), B: site(5, true), MB: site(4), DL: site(3), L: site(3), ML: site(6) }, mobility: 1 } }));
  ok(await w.call(dr, "PUT", "/v1/perio/pa1/teeth/11", { measures: { sites: { B: site(2), MB: site(3) } } }));
  token = w.tokens.sign({ userId: "dr-1", orgId: S.orgId, role: "STAFF", permissions: ["dental.view", "dental.chart", "dental.sign"], credentialStatus: "VERIFIED" }, 3600);
  ready = true;
});
after(async () => { await browser?.close(); await w?.close(); });

async function page_(lang: "en" | "ar", scheme: "light" | "dark", vw: number, vh: number) {
  const ctx = await browser.newContext({ viewport: { width: vw, height: vh }, colorScheme: scheme, locale: lang === "ar" ? "ar-EG" : "en-GB" }); const page = await ctx.newPage(); const problems: string[] = [];
  page.on("console", (m: any) => { if (m.type() === "error" || /Content Security Policy/i.test(m.text())) problems.push(m.text()); }); page.on("pageerror", (e: Error) => problems.push(e.message));
  await page.addInitScript(([t, l, sc]: string[]) => { try { if (sessionStorage.getItem("kd_seeded")) return; sessionStorage.setItem("kd_seeded", "1"); sessionStorage.setItem("kd_token", t!); localStorage.setItem("kd_lang", l!); localStorage.setItem("kd_theme", sc!); } catch { /* */ } }, [token, lang, scheme]);
  await page.goto(`${w.base}/app/#/patients/${S.patient}/perio`); await page.waitForSelector(".perio table input", { timeout: 8000 }); await page.waitForTimeout(250);
  return { ctx, page, problems };
}
const violations = async (page: any) => { await page.evaluate(readFileSync(axePath!, "utf8")); return page.evaluate(async () => (await (window as any).axe.run(document, { runOnly: { type: "tag", values: ["wcag2a", "wcag2aa", "wcag21a", "wcag21aa", "wcag22aa", "best-practice"] } })).violations.map((v: any) => ({ id: v.id, nodes: v.nodes.length, sample: v.nodes[0]?.html?.slice(0, 140) }))); };

for (const [lang, scheme, vw, vh] of [["en", "light", 1280, 900], ["ar", "dark", 1280, 900], ["en", "dark", 375, 780], ["ar", "light", 375, 780]] as const) {
  test(`the populated periodontal chart is axe-clean and every cell is named: ${lang} ${scheme} ${vw}px`, async (ctx) => {
    if (!ready) return ctx.skip("browser tooling not available");
    const { ctx: bc, page, problems } = await page_(lang, scheme, vw, vh);
    assert.deepEqual(await violations(page), [], "axe violations on the populated chart");
    const unnamed = await page.evaluate(() => [...document.querySelectorAll(".perio input")].filter((i) => !(i.getAttribute("aria-label") || "").trim()).length);
    assert.equal(unnamed, 0, "every probing, recession, bleeding, plaque, mobility and furcation input has an accessible name");
    const region = await page.evaluate(() => { const r = document.querySelector(".perio")!; return { role: r.getAttribute("role"), name: (r.getAttribute("aria-label") || "").length > 0, tab: r.getAttribute("tabindex"), dir: getComputedStyle(r).direction }; });
    assert.deepEqual([region.role, region.name, region.tab, region.dir], ["region", true, "0", "ltr"], "named, focusable, clinical orientation kept");
    assert.equal(await page.evaluate(() => document.scrollingElement!.scrollWidth <= window.innerWidth + 1), true, "the page does not scroll sideways; only the chart region scrolls");
    assert.deepEqual(problems, [], "no console error and no CSP violation"); await bc.close();
  });
}

test("keyboard-first entry: Enter moves to the next cell, leaving a tooth saves it, the result is announced in a polite live region", async (ctx) => {
  if (!ready) return ctx.skip("browser tooling not available");
  const { ctx: bc, page, problems } = await page_("en", "light", 1280, 900);
  const cell = (fdi: number, key: string) => page.locator(`.perio [data-t="${fdi}"][data-k="${key}"]`);
  await cell(16, "DB.pdMm").focus(); await page.keyboard.press("Enter");
  const moved = await page.evaluate(() => { const a = document.activeElement as HTMLElement; return { tag: a.tagName, key: a.getAttribute("data-k"), tooth: a.getAttribute("data-t") }; });
  assert.notEqual(moved.key, "DB.pdMm", "Enter left the first cell"); assert.equal(moved.tag, "INPUT");
  // type a new probing depth and move focus out of the tooth: it is saved through the API and announced
  await cell(16, "MB.pdMm").fill("7"); await cell(11, "B.pdMm").focus();
  await page.waitForFunction(() => /16/.test(document.querySelector('.perio')?.parentElement?.querySelector('[role="status"]')?.textContent ?? ""), null, { timeout: 5000 });
  const live = await page.evaluate(() => { const s = document.querySelector('[role="status"][aria-live="polite"]'); return s ? s.textContent : null; });
  assert.ok(live && live.length > 0, "the save is announced");
  const saved = ok(await w.call(who.dentist(S.orgId), "GET", "/v1/perio/pa1")).findings["16"][0].sites.MB.pdMm; assert.equal(saved, 7, "the value typed by keyboard is stored");
  assert.deepEqual(problems, []); await bc.close();
});
