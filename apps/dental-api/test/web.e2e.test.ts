import test, { after, before } from "node:test";
import assert from "node:assert/strict";
import { createRequire } from "node:module";
import { existsSync, readFileSync } from "node:fs";
import { ALL_FLAGS, giveConsent, buildSite, createWorld, ok, who, STER_POLICY } from "./helpers.ts";
import type { World, Site } from "./helpers.ts";

/** The clinic's own day (Africa/Cairo, as the app shows it), so seeded visits land on "today" whatever UTC hour the suite runs at. */
const CLINIC_TZ = "Africa/Cairo";
const clinicParts = (ms: number) => Object.fromEntries(new Intl.DateTimeFormat("en-US", { timeZone: CLINIC_TZ, hourCycle: "h23", year: "numeric", month: "2-digit", day: "2-digit", hour: "2-digit", minute: "2-digit", second: "2-digit" }).formatToParts(new Date(ms)).map((p) => [p.type, p.value]));
const clinicOffset = (ms: number) => { const p = clinicParts(ms); return Date.UTC(+p.year!, +p.month! - 1, +p.day!, +p.hour!, +p.minute!, +p.second!) - Math.floor(ms / 1000) * 1000; };
const clinicDay = (offsetDays = 0) => { const p = clinicParts(Date.now()); return new Date(Date.UTC(+p.year!, +p.month! - 1, +p.day! + offsetDays)).toISOString().slice(0, 10); };
const clinicAt = (offsetDays: number, h: number, m = 0): Date => { const guess = Date.parse(`${clinicDay(offsetDays)}T${String(h).padStart(2, "0")}:${String(m).padStart(2, "0")}:00Z`); return new Date(guess - clinicOffset(guess - clinicOffset(guess))); };

/**
 * Real browser pass over the Dental workspace (Playwright + axe-core): sign in, chart a tooth on the odontogram, keyboard navigation, plan and billing screens,
 * English and Arabic (RTL), light and dark, desktop and a 375px phone. WCAG 2.1 A/AA and best-practice rules must report no violation; the strict CSP must hold
 * (no console error, no violation). Skipped when Playwright, a browser or axe-core is missing (KX_REQUIRE_BROWSER=1 turns that into a failure).
 */
const here = new URL(".", import.meta.url).pathname; const req = createRequire(here);
const find = (c: string[]) => c.find((p) => existsSync(p));
const AXE = find([process.env.AXE_CORE_PATH ?? "", `${here}../../../../../kiorly-lab/node_modules/axe-core/axe.min.js`, `${here}../../../../../kiorly-marketplace/node_modules/axe-core/axe.min.js`, `${here}../../../node_modules/axe-core/axe.min.js`, `${here}../../../../kiorly-marketplace/node_modules/axe-core/axe.min.js`, `${here}../../../../kiorly-lab/node_modules/axe-core/axe.min.js`].filter(Boolean));
let pw: any = null; for (const p of ["playwright", `${here}../../../../../node_modules/playwright`, `${here}../../../../node_modules/playwright`]) { try { pw = req(p); break; } catch { /* next */ } }
let w: World; let browser: any; let base = ""; let s: Site; let token = ""; let ready = false;

before(async () => {
  if (!pw || !AXE) { if (process.env.KX_REQUIRE_BROWSER) throw new Error("browser tooling missing"); return; }
  try { browser = await pw[process.env.KX_BROWSER || "chromium"].launch(/* firefox or webkit when installed */); } catch { if (process.env.KX_REQUIRE_BROWSER) throw new Error("no browser"); return; }
  w = await createWorld(); w.clock.t = Date.now(); base = w.base;
  s = await buildSite(w, { label: "ui", flags: [...ALL_FLAGS, "dental.financial_intelligence"] }); const dr = who.dentist(s.orgId), adm = who.admin(s.orgId), fd = { ...who.viewer(s.orgId), permissions: ["dental.view", "dental.front_desk"] };
  const prof = { fullName: "مريض تجريبي", phone: "+201000000001", locale: "ar", messagingOptIn: true, allergies: ["بنسلين"], conditions: [], medications: [] };
  ok(await w.call(fd, "POST", "/v1/patients", { patientRef: "p-ui", dob: "1988-04-04", profile: prof }));
  ok(await w.call(adm, "PUT", "/v1/config/fee-schedule", { currency: "EGP", pricesMinor: { "KD-EXAM": 30000, "KD-FILL-COMP": 80000 } }));
  ok(await w.call(adm, "PUT", "/v1/config/dental/ORGANIZATION", { reason: "ui test", value: { sterilization: STER_POLICY, chairTurnoverMinutes: 15 } }));
  await giveConsent(w, s.orgId, "p-ui", "c-ui");
  ok(await w.call(dr, "POST", "/v1/exams", { examId: "e-ui", patientRef: "p-ui", dentition: "PERMANENT" }));
  ok(await w.call(dr, "PUT", "/v1/exams/e-ui/teeth/16", { findings: [{ condition: "CARIES", surfaces: ["O", "M"] }] })); ok(await w.call(dr, "PUT", "/v1/exams/e-ui/teeth/36", { findings: [{ condition: "MISSING" }] }));
  ok(await w.call(dr, "POST", "/v1/plans", { planId: "pl-ui", patientRef: "p-ui", items: [{ id: "i1", procedureCode: "KD-EXAM", phase: 1 }, { id: "i2", procedureCode: "KD-FILL-COMP", phase: 2, tooth: 16, surfaces: ["O"], dependsOn: ["i1"] }] }));
  ok(await w.call(dr, "POST", "/v1/plans/pl-ui/present", {})); ok(await w.call(dr, "POST", "/v1/plans/pl-ui/accept", { by: "PATIENT", consentRef: "c-ui" }));
  const day = clinicAt(0, 10);
  ok(await w.call(fd, "POST", "/v1/appointments", { appointmentId: "a-ui", patientRef: "p-ui", chairId: "chair1", dentistId: "dr-1", reason: "حشو", start: day.toISOString(), end: new Date(day.getTime() + 1800000).toISOString() }));
  const b = { ...who.viewer(s.orgId), permissions: ["dental.view", "dental.billing.view", "dental.billing.manage"] };
  ok(await w.call(b, "POST", "/v1/invoices", { invoiceId: "inv-ui", patientRef: "p-ui", planId: "pl-ui", itemIds: ["i1"] })); ok(await w.call(b, "POST", "/v1/invoices/inv-ui/issue", {}));
  // V4.2 screens need real rows: a quotation, a used material lot and detected actions
  ok(await w.call(adm, "POST", "/v1/material-lots", { lotId: "lot-ui", kind: "RESTORATIVE", name: "Composite A2", manufacturer: "Fixture Dental", reference: "CA2", lot: "L-UI-1", expiry: new Date(Date.now() + 10 * 86_400_000).toISOString().slice(0, 10), qty: 5, unitCostMinor: 10000 }));
  ok(await w.call(dr, "POST", "/v1/material-usages", { usageId: "use-ui", lotId: "lot-ui", patientRef: "p-ui", planId: "pl-ui", itemId: "i2", tooth: 16 }));
  ok(await w.call(dr, "POST", "/v1/plans/pl-ui/quotations", { quotationId: "qt-ui" }));
  ok(await w.call(adm, "POST", "/v1/actions/scan", {}));
  token = w.tokens.sign({ userId: "dr-1", orgId: s.orgId, role: "STAFF", permissions: ["dental.view", "dental.chart", "dental.sign", "dental.plan", "dental.treat", "dental.imaging.request", "dental.billing.view", "dental.prescribe", "dental.front_desk", "dental.admin", "dental.billing.manage", "dental.lab.manage", "dental.sterilization.manage", "dental.assist", "dental.consent.manage"], credentialStatus: "VERIFIED" }, 3600);
  ready = true;
});
after(async () => { await browser?.close(); await w?.close(); });

async function open(opts: { lang: "en" | "ar"; scheme: "light" | "dark"; w: number; h: number }) {
  const ctx = await browser.newContext({ viewport: { width: opts.w, height: opts.h }, colorScheme: opts.scheme, locale: opts.lang === "ar" ? "ar-EG" : "en-GB" });
  const page = await ctx.newPage(); const problems: string[] = [];
  page.on("console", (m: any) => { if (m.type() === "error" || /Content Security Policy/i.test(m.text())) problems.push(m.text()); }); page.on("pageerror", (e: Error) => problems.push(e.message));
  await page.addInitScript(([t, l, sc]: string[]) => { try { if (sessionStorage.getItem("kd_seeded")) return; sessionStorage.setItem("kd_seeded", "1"); sessionStorage.setItem("kd_token", t!); localStorage.setItem("kd_lang", l!); localStorage.setItem("kd_theme", sc!); } catch { /* */ } }, [token, opts.lang, opts.scheme]);
  return { ctx, page, problems };
}
const axe = async (page: any, label: string) => {
  await page.evaluate(readFileSync(AXE!, "utf8")); // evaluated through the debugger protocol, so the page keeps its strict CSP
  const r = await page.evaluate(async () => (await (window as any).axe.run(document, { runOnly: { type: "tag", values: ["wcag2a", "wcag2aa", "wcag21a", "wcag21aa", "wcag22aa", "best-practice"] } })).violations.map((v: any) => ({ id: v.id, n: v.nodes.length, impact: v.impact, sample: v.nodes[0]?.html?.slice(0, 160) })));
  return r.map((v: any) => ({ ...v, where: label }));
};
const go = async (page: any, hash: string, wait = "main h1, main h2, main .empty") => { await page.goto(`${base}/app/#${hash}`); try { await page.waitForSelector(wait, { timeout: 6000 }); } catch (e) { throw new Error(`${hash}: "${wait}" not found; page shows: ${(await page.locator("main").innerText()).slice(0, 300)}`); } await page.waitForTimeout(250); };

test("odontogram workflow in the browser: chart a tooth, surfaces from the chart and from the panel, keyboard navigation, sign; saved through the API", async (ctx) => {
  if (!ready) return ctx.skip("browser tooling not available");
  const { page, problems, ctx: bc } = await open({ lang: "en", scheme: "light", w: 1280, h: 900 });
  await go(page, "/patients/p-ui/chart", ".odo-svg");
  assert.equal(await page.locator("g.tooth").count(), 32, "32 permanent teeth");
  assert.ok((await page.locator('g.tooth[data-fdi="16"] polygon.srf.caries').count()) === 2, "caries on O and M is drawn with the caries pattern class");
  assert.ok((await page.locator('g.tooth[data-fdi="36"].missing').count()) === 1);
  await page.click('g.tooth[data-fdi="26"] .num'); await page.waitForSelector("text=Add a finding");
  await page.locator('.card button.chip:has-text("O ·")').click(); await page.locator('.card button.chip:has-text("D ·")').click();
  await page.selectOption('.card select >> nth=0', "RESTORATION"); await page.click('button:has-text("Add finding")'); await page.waitForSelector('g.tooth[data-fdi="26"] polygon.srf.restoration');
  const exam = ok(await w.call(who.dentist(s.orgId), "GET", "/v1/exams/e-ui")); assert.deepEqual(exam.findings["26"][0].surfaces, ["D", "O"]); assert.equal(exam.findings["26"][0].material, "COMPOSITE");
  // clicking a surface in the drawing toggles it
  await page.click('g.tooth[data-fdi="46"] .num'); await page.click('g.tooth[data-fdi="46"] polygon.srf >> nth=4'); assert.equal(await page.locator('g.tooth[data-fdi="46"] polygon.srf.on').count(), 1);
  // keyboard: arrow keys move focus along the arch; Enter selects
  await page.focus('g.tooth[data-fdi="11"]'); await page.keyboard.press("ArrowRight"); assert.equal(await page.evaluate(() => document.activeElement?.getAttribute("data-fdi")), "21"); await page.keyboard.press("Enter"); await page.waitForSelector("h2:has-text('21')");
  // numbering systems change the labels
  await page.click('button:has-text("Universal")'); assert.match(await page.locator('g.tooth[data-fdi="16"] .num').textContent(), /^3$/); await page.click('button:has-text("FDI")');
  await page.click('button:text-is("Sign")'); await page.click('.modal button:text-is("Sign")'); await page.waitForSelector('text=Signed'); assert.equal(ok(await w.call(who.dentist(s.orgId), "GET", "/v1/exams/e-ui")).status, "SIGNED");
  assert.deepEqual(problems, []); await bc.close();
});

test("D01 calendar in the browser: drag a visit to a later time on the same chair; the move is saved through the API; the Move dialog is the keyboard path", async (ctx) => {
  if (!ready) return ctx.skip("browser tooling not available");
  const fd = { ...who.viewer(s.orgId), permissions: ["dental.view", "dental.front_desk"] };
  const day = clinicAt(1, 8); const date = clinicDay(1);
  ok(await w.call(fd, "POST", "/v1/appointments", { appointmentId: "a-drag", patientRef: "p-ui", chairId: "chair1", dentistId: "dr-9", reason: "check", start: day.toISOString(), end: new Date(day.getTime() + 1_800_000).toISOString() }));
  const { page, problems, ctx: bc } = await open({ lang: "en", scheme: "light", w: 1280, h: 900 });
  await go(page, `/calendar?date=${date}`, ".cal-wrap");
  const target = new Date(day.getTime() + 2 * 3_600_000).toISOString();
  await page.locator('.cal-appt[data-id="a-drag"]').dragTo(page.locator(`.cal-cell[data-chair="chair1"][data-at="${target}"]`));
  await page.waitForSelector("text=Visit moved");
  assert.equal(ok(await w.call(fd, "GET", "/v1/appointments/a-drag")).appointment.start, target);
  await page.locator('.cal-appt[data-id="a-drag"] button').click(); await page.waitForSelector(".modal");
  assert.ok(await page.locator('.modal input[type="time"]').count() === 1, "keyboard path: chair and time fields");
  await page.keyboard.press("Escape");
  assert.deepEqual(problems, []); await bc.close();
});

test("S04 pay-by-link page in the browser: an invalid link says so; a real link shows only the practice, invoice and amount due; axe-clean, no CSP error", async (ctx) => {
  if (!ready) return ctx.skip("browser tooling not available");
  await w.db.system((c) => c.query("insert into flag_state(org_id,key,enabled,updated_by,gate_evidence) values($1,'dental.kiorly_pay',true,'test','G-test') on conflict (org_id,key) do update set enabled=true", [s.orgId]));
  const l = ok(await w.call({ ...who.viewer(s.orgId), permissions: ["dental.view", "dental.billing.view", "dental.billing.manage"] }, "POST", "/v1/invoices/inv-ui/pay-links", {}));
  const { page, problems, ctx: bc } = await open({ lang: "ar", scheme: "light", w: 375, h: 780 });
  await page.goto(`${base}/app/pay.html#nobody/aaaaaaaa.bbbbbbbbbbbbbbbbbbbbbbbb`); await page.waitForFunction(() => document.querySelector("#status")?.textContent?.includes("غير صالح"));
  problems.length = 0; // the browser logs the deliberate 404 of the invalid link
  await page.goto(`${base}/app/pay.html#${l.url.split("#")[1]}`); await page.reload(); await page.waitForSelector("#box:not([hidden]) dl");
  const txt = await page.locator("#box").innerText(); assert.ok(!txt.includes("مريض تجريبي"), "no patient name on the payment page"); assert.equal(await page.evaluate(() => document.documentElement.dir), "rtl");
  assert.deepEqual(await axe(page, "/pay.html"), []); assert.equal(await page.evaluate(() => document.scrollingElement!.scrollWidth <= window.innerWidth + 1), true);
  await w.db.system((c) => c.query("update flag_state set enabled=false where org_id=$1 and key='dental.kiorly_pay'", [s.orgId]));
  assert.deepEqual(problems, []); await bc.close();
});

for (const lang of ["en", "ar"] as const) for (const scheme of ["light", "dark"] as const) for (const [name, vw, vh] of [["desktop", 1280, 900], ["phone", 375, 780]] as const) {
  test(`axe (WCAG 2.2 A/AA + best practice), strict CSP and no horizontal scroll: ${lang} ${scheme} ${name}`, async (ctx) => {
    if (!ready) return ctx.skip("browser tooling not available");
    const { page, problems, ctx: bc } = await open({ lang, scheme, w: vw, h: vh }); const found: any[] = [];
    for (const [hash, sel] of [["/today", "main .stat"], ["/patients", "main table, main .empty"], ["/patients/p-ui", "main .card"], ["/patients/p-ui/chart", ".odo-svg"], ["/patients/p-ui/perio", "main .banner, main .empty, .perio"], ["/patients/p-ui/plans", ".phase"], ["/patients/p-ui/notes", "main .empty, main .card"], ["/patients/p-ui/files", "main table, main .empty, main .banner"], ["/patients/p-ui/consents", "table"], ["/patients/p-ui/rx", "main .banner"], ["/patients/p-ui/billing", "main table"], ["/patients/p-ui/chairside", "main [role=tabpanel] table"], ["/present/pl-ui", "main .stat"], ["/command", "main .kc-board .kc-card"], ["/actions", "main table"], ["/materials", "main table"], ["/schedule", ".sched"], ["/recalls", "main table, main .empty"], ["/billing", "main table, main .empty"], ["/lab", "main .empty, main table"], ["/sterilization", "main .empty, main table"], ["/reports", ".stat"], ["/settings/readiness", "ol"], ["/calendar", ".cal-wrap, main .empty"], ["/practice/worklist", "main [role=tabpanel] table, main [role=tabpanel] .empty"], ["/practice/kpis", "main [role=tabpanel] table, main [role=tabpanel] .empty"], ["/practice/inventory", "main [role=tabpanel] .stack"], ["/practice/waitlist", "main [role=tabpanel] .stack"], ["/practice/dsr", "main [role=tabpanel] .banner"], ["/practice/reviews", "main [role=tabpanel] .banner"], ["/settings/general", ".form"], ["/settings/fees", "table"], ["/settings/forms", "main .empty, main table"], ["/settings/credentials", "main table, main .empty"], ["/settings/connect", "main .card"], ["/kiorly-connect", "main .card"], ["/kiorly-connect", "main .card"], ["/settings/integrations", ".stat"], ["/settings/audit", "main table, main .banner"]] as const) {
      await go(page, hash, sel);
      assert.equal(await page.evaluate(() => document.documentElement.dir), lang === "ar" ? "rtl" : "ltr"); assert.equal(await page.evaluate(() => document.scrollingElement!.scrollWidth <= window.innerWidth + 1), true, `${hash}: horizontal scroll at ${vw}px`);
      found.push(...(await axe(page, `${hash}`)));
      if (process.env.KX_UI_SHOTS) await page.screenshot({ path: `${process.env.KX_UI_SHOTS}/${lang}-${scheme}-${name}${hash.replace(/[^a-z0-9]+/gi, "-")}.png`, fullPage: true });
    }
    assert.deepEqual(found, [], `axe violations (${lang} ${scheme} ${name}): ${JSON.stringify(found)}`);
    assert.deepEqual(problems, [], "no console error and no CSP violation"); await bc.close();
  });
}

test("Arabic uses Arabic-Indic digits and right-to-left layout; the language switch persists; sign-out returns to the sign-in page", async (ctx) => {
  if (!ready) return ctx.skip("browser tooling not available");
  const { page, ctx: bc } = await open({ lang: "ar", scheme: "light", w: 1280, h: 900 }); await go(page, "/patients/p-ui/chart", ".odo-svg");
  assert.match(await page.locator('g.tooth[data-fdi="16"] .num').textContent(), /^16$/, "Western digits by default, as in the staff app"); assert.equal(await page.evaluate(() => document.documentElement.lang), "ar");
  ok(await w.call(who.admin(s.orgId), "PUT", "/v1/config/dental/ORGANIZATION", { reason: "digits", value: { arabicDigits: true, sterilization: STER_POLICY, chairTurnoverMinutes: 15 } })); await go(page, "/patients/p-ui/chart", ".odo-svg"); await page.reload(); await page.waitForSelector(".odo-svg");
  assert.match(await page.locator('g.tooth[data-fdi="16"] .num').textContent(), /^١٦$/, "Arabic-Indic digits when the clinic chooses them");
  ok(await w.call(who.admin(s.orgId), "PUT", "/v1/config/dental/ORGANIZATION", { reason: "digits off", value: { arabicDigits: false, sterilization: STER_POLICY, chairTurnoverMinutes: 15 } }));
  await page.click("#langBtn"); await page.waitForSelector("g.tooth"); assert.equal(await page.evaluate(() => document.documentElement.dir), "ltr"); assert.equal(await page.evaluate(() => localStorage.getItem("kd_lang")), "en");
  await page.click("#outBtn"); await page.waitForSelector("#login:not([hidden])"); assert.equal(await page.evaluate(() => sessionStorage.getItem("kd_token")), null); await bc.close();
});

test("plan screen: completing a session from the screen applies the clinical rule; billing screen takes a payment", async (ctx) => {
  if (!ready) return ctx.skip("browser tooling not available");
  const { page, problems, ctx: bc } = await open({ lang: "en", scheme: "light", w: 1280, h: 900 }); await go(page, "/patients/p-ui/plans", ".phase");
  assert.ok((await page.locator(".phase").count()) === 2); await page.locator('.item:has-text("Comprehensive examination") button:has-text("Complete a session")').click(); await page.waitForSelector('.item:has-text("Comprehensive examination"):has-text("1/1")');
  assert.equal(ok(await w.call(who.dentist(s.orgId), "GET", "/v1/plans/pl-ui")).plan.items[0].status, "DONE");
  await go(page, "/patients/p-ui/billing", "table"); await page.click('button:has-text("Take payment")'); await page.click('.modal button:has-text("Save")'); await page.waitForSelector('.badge:text-is("Paid")');
  assert.equal(ok(await w.call({ ...who.viewer(s.orgId), permissions: ["dental.view", "dental.billing.view"] }, "GET", "/v1/invoices/inv-ui")).state, "PAID");
  assert.deepEqual(problems, []); await bc.close();
});

test("V4.2 screens: quotation accepted as money only, patient presentation, command center drill-down, action assigned and started, lot recall reaches the patient's chairside", async (ctx) => {
  if (!ready) return ctx.skip("browser tooling not available");
  const { page, problems, ctx: bc } = await open({ lang: "en", scheme: "light", w: 1280, h: 900 });
  const dr = who.dentist(s.orgId), adm = who.admin(s.orgId);
  await go(page, "/patients/p-ui/plans", ".phase"); await page.click('button:has-text("Quotations")'); await page.click('.modal button:text-is("Accept price")');
  await page.fill(".modal input", "Test Patient"); await page.click('.modal .actions button:has-text("Save")'); await page.waitForSelector('.modal .badge:text-is("Accepted")');
  assert.equal(ok(await w.call(dr, "GET", "/v1/plans/pl-ui/quotations")).quotations[0].status, "ACCEPTED");
  await page.click('.modal .actions button:has-text("Close")');
  await go(page, "/present/pl-ui", "main .stat"); const shown = await page.locator("main:visible").innerText(); assert.match(shown, /Quoted price/); assert.match(shown, /not consent/);
  await go(page, "/command", "main .stat"); await page.locator('.card:has-text("Procedure profitability")').waitFor();
  await page.locator('button:has-text("See records")').first().click(); await page.waitForSelector(".modal table"); await page.keyboard.press("Escape");
  await page.click('button:text-is("Add to the action list")'); await page.locator('main button:has-text("Investigate")').first().click(); await page.waitForSelector('main .badge:text-is("Investigating")');
  await go(page, "/actions", "main table"); const row = page.locator('tr:has-text("Material close to expiry")');
  await row.locator('button:has-text("Assign")').click(); await page.click('.modal .actions button:has-text("Save")'); await row.locator('button:has-text("Start")').click(); await page.waitForSelector('tr:has-text("Material close to expiry") .badge:has-text("In progress")');
  await go(page, "/materials", "main table"); await page.click('button:text-is("Recall lot")'); await page.fill(".modal input", "supplier notice"); await page.click('.modal .actions button:has-text("Save")'); await page.waitForSelector('main .badge:text-is("Recalled")');
  await go(page, "/patients/p-ui/chairside", "main [role=tabpanel] table"); await page.waitForSelector('main [role=tabpanel] .badge:text-is("Recalled")');
  assert.equal(ok(await w.call(adm, "GET", "/v1/material-lots/lot-ui/trace")).uses[0].patientRef, "p-ui");
  assert.deepEqual(problems, []); await bc.close();
});

test("screenshots for the docs (only when KD_SCREENSHOTS names a folder)", async (ctx) => {
  const dir = process.env.KD_SCREENSHOTS; if (!ready || !dir) return ctx.skip("opt-in");
  for (const [lang, scheme, vw, vh, tag] of [["en", "light", 1360, 900, "en-light"], ["ar", "dark", 1360, 900, "ar-dark"], ["en", "light", 390, 844, "phone"]] as const) {
    const { page, ctx: bc } = await open({ lang, scheme, w: vw, h: vh });
    for (const [hash, sel, name] of [["/patients/p-ui/chart", ".odo-svg", "chart"], ["/patients/p-ui/plans", ".phase", "plans"], ["/schedule", ".sched", "schedule"], ["/today", ".stat", "today"], ["/patients/p-ui/perio", "main", "perio"], ["/settings/readiness", "ol", "readiness"]] as const) {
      await go(page, hash, sel); if (name === "chart") { await page.click('g.tooth[data-fdi="16"] .num'); await page.waitForTimeout(200); } await page.screenshot({ path: `${dir}/${name}-${tag}.png` });
    }
    await bc.close();
  }
});

test("command center: chair timeline, selection without cross-patient leakage, search, week and list views, plan and recall actions, EN/AR, light/dark, phone", async (ctx) => {
  if (!ready) return ctx.skip("browser tooling not available");
  const fd = { ...who.viewer(s.orgId), permissions: ["dental.view", "dental.front_desk"] };
  ok(await w.call(fd, "POST", "/v1/patients", { patientRef: "p-ui2", dob: "2015-06-01", profile: { fullName: "طفل تجريبي", phone: "+201000000002", locale: "ar", messagingOptIn: true, allergies: [], conditions: [], medications: [] } }));
  const day = clinicAt(0, 11);
  ok(await w.call(fd, "POST", "/v1/appointments", { appointmentId: "a-ui2", patientRef: "p-ui2", chairId: "chair1", dentistId: "dr-1", reason: "متابعة", start: day.toISOString(), end: new Date(day.getTime() + 1800000).toISOString() }));
  // content for every card (synthetic): a released and a failed cycle with packs, an overdue recall, a plan waiting for a decision, a visit linked to a tooth, more chairs and one closed
  const adm = who.admin(s.orgId), a = { ...who.assistant(s.orgId) }, dr = who.dentist(s.orgId);
  const cyc = (id: string, n: number, temp: number) => ({ cycleId: id, sterilizerId: "AC-1", cycleNumber: n, program: "P134", startedAt: new Date().toISOString(), measured: { temperatureC: temp, holdMinutes: 5 }, chemicalIndicator: "PASS", biologicalIndicator: "PASS" });
  ok(await w.call(a, "POST", "/v1/sterilizer-cycles", cyc("cc-c1", 1, 134))); ok(await w.call(a, "POST", "/v1/sterilizer-cycles", cyc("cc-c2", 2, 120)));
  ok(await w.call(a, "POST", "/v1/packs", { packId: "cc-pk1", cycleId: "cc-c1", label: "Exam set" }));
  ok(await w.call(fd, "POST", "/v1/recalls", { recallId: "cc-r1", patientRef: "p-ui2", kind: "HYGIENE", dueOn: new Date(Date.now() - 100 * 86_400_000).toISOString().slice(0, 10) }));
  ok(await w.call(dr, "POST", "/v1/plans", { planId: "cc-pl2", patientRef: "p-ui2", items: [{ id: "cc-i1", procedureCode: "KD-FILL-COMP", phase: 1, tooth: 55, surfaces: ["O"] }] })); ok(await w.call(dr, "POST", "/v1/plans/cc-pl2/present", {}));
  for (const [chairId, label] of [["chair2", "Chair 2"], ["chair3", "Chair 3"], ["chair4", "Chair 4"]]) ok(await w.call(adm, "POST", "/v1/chairs", { chairId, branchId: "b1", label }));
  const at = (h: number, m = 0) => clinicAt(0, h, m).toISOString();
  ok(await w.call(adm, "POST", "/v1/downtime", { downtimeId: "cc-dt", resourceRef: "chair4", startsAt: at(7), reason: "compressor" }));
  ok(await w.call(fd, "POST", "/v1/appointments", { appointmentId: "a-ui3", patientRef: "p-ui", chairId: "chair2", dentistId: "dr-2", reason: "حشو", start: at(9), end: at(10), planId: "pl-ui", itemIds: ["i2"] }));
  const shots = process.env.KX_UI_SHOTS;
  const { page, problems, ctx: bc } = await open({ lang: "en", scheme: "light", w: 1440, h: 900 });
  const requests: string[] = []; page.on("request", (r: any) => { if (r.url().includes("/v1/")) requests.push(new URL(r.url()).pathname); });
  const started = Date.now();
  await go(page, "/today", ".wg-schedule .tl-item");
  // the private Ivory skin applies when the deploy fetched it; a checkout without it keeps the shared look
  const skinned = !!JSON.parse(readFileSync(`${here}../../dental-web/public/premium/manifest.json`, "utf8")).families?.ivory;
  if (skinned) await page.waitForSelector('.cc[data-skin="ivory"]'); else assert.equal(await page.locator(".cc[data-skin]").count(), 0);
  const loadMs = Date.now() - started; const firstLoad = requests.length;
  assert.equal(await page.locator('.wg-patient h3').count(), 0, "nothing is selected on its own when nobody is in a chair");
  assert.equal(await page.locator(".tl-item").count(), 3); assert.equal(await page.locator(".tl-block").count(), 1, "the closed chair is marked");
  await page.click('.tl-item[data-id="a-ui"]'); await page.waitForSelector(".wg-patient .pt-who h3:has-text('مريض تجريبي')");
  assert.match(await page.locator(".wg-patient").innerText(), /بنسلين/, "the allergy is on the card");
  assert.equal(await page.locator(".wg-patient g.tooth.marked").count(), 0, "no teeth are marked for a visit that is not linked to plan items");
  // switching quickly: the earlier patient's slower answers must not appear under the later one
  await page.route("**/v1/patients/p-ui/summary", async (r: any) => { await new Promise((res) => setTimeout(res, 900)); await r.continue(); });
  await page.click('.tl-item[data-id="a-ui2"]'); await page.waitForSelector(".wg-patient h3:has-text('طفل تجريبي')");
  await page.click('.tl-item[data-id="a-ui"]'); await page.click('.tl-item[data-id="a-ui2"]'); await page.waitForTimeout(1400);
  assert.equal(await page.locator(".wg-patient h3").innerText(), "طفل تجريبي"); assert.doesNotMatch(await page.locator(".wg-patient").innerText(), /بنسلين/);
  await page.unroute("**/v1/patients/p-ui/summary");
  await page.fill(".wg-search", "طفل"); assert.equal(await page.locator(".tl-item.dim").count(), 2); await page.fill(".wg-search", "");
  await page.click('.wg-tools button:has-text("List")'); assert.equal(await page.locator(".ag-item").count(), 3);
  await page.click('.wg-tools button:has-text("Week")'); await page.waitForSelector(".agenda.week");
  await page.click('.wg-tools button:has-text("Day")'); await page.click('.wg-tools button:has-text("Timeline")'); await page.waitForSelector(".tl-item");
  // check in then seat from the card: state comes back from the server
  await page.click('.tl-item[data-id="a-ui"]'); await page.click('.wg-patient button:has-text("Check in")'); await page.click('.wg-patient button:has-text("Seat")'); await page.waitForSelector('.tl-item.s-IN_CHAIR[data-id="a-ui"]');
  assert.equal(await page.locator(".wg-plans").count(), 1); assert.equal(await page.locator(".wg-recall").count(), 1); assert.equal(await page.locator(".wg-steril").count(), 1);
  // the visit linked to a plan item marks its tooth; content cards show recorded facts
  await page.click('.tl-item[data-id="a-ui3"]'); await page.waitForSelector(".wg-patient g.tooth.marked"); assert.equal(await page.locator(".wg-patient g.tooth.marked").getAttribute("data-fdi"), "16");
  assert.match(await page.locator(".wg-steril").innerText(), /AC-1 #2[\s\S]*Failed/i);
  assert.match(await page.locator(".wg-plans").innerText(), /طفل تجريبي/); assert.match(await page.locator(".wg-recall").innerText(), /طفل تجريبي/);
  await page.click('.wg-recall button:has-text("Remind all")'); await page.waitForSelector(".modal .msg-preview"); assert.deepEqual(await axe(page, "recall preview"), []);
  if (shots) await page.screenshot({ path: `${shots}/cc-recall-preview.png` });
  await page.click('.modal button:has-text("Queue messages")'); await page.waitForSelector("text=Queued: 1");
  await page.click('.tl-item[data-id="a-ui"]'); await page.waitForSelector(".wg-patient h3:has-text('مريض تجريبي')");
  assert.ok(await page.evaluate(() => { const b = document.querySelector(".wg-patient .odo-scroll")!; return b.scrollWidth <= b.clientWidth + 1; }), "the whole mouth is visible in the desktop patient column");
  assert.deepEqual(await axe(page, "today en light"), []);
  assert.ok(await page.evaluate(() => document.documentElement.scrollWidth <= document.documentElement.clientWidth + 1), "no page overflow at 1440");
  if (shots) await page.screenshot({ path: `${shots}/cc-en-light-1440.png`, fullPage: true });
  // Layout rules: a readable tooth chart, even figure rows, and repeated messages shown once
  for (const width of [1440, 1024, 390]) {
    await page.setViewportSize({ width, height: 900 }); await page.waitForTimeout(200);
    const m = await page.evaluate(() => ({ chart: document.querySelector(".pt-chart .odo-svg")!.getBoundingClientRect().width, rows: [...new Set([...document.querySelectorAll(".cc-strip .stat")].map((e) => Math.round(e.getBoundingClientRect().top)))].length, over: document.documentElement.scrollWidth - innerWidth }));
    assert.ok(m.chart >= 540, `tooth chart is ${m.chart}px wide at ${width}`); assert.equal(m.rows, width >= 1440 ? 1 : 2, `figure rows at ${width}`); assert.ok(m.over <= 0, `page overflows by ${m.over}px at ${width}`);
  }
  await page.setViewportSize({ width: 1440, height: 900 });
  assert.equal(await page.evaluate(async () => { const { toast } = await import(new URL("js/ui.js", location.origin + "/app/").href); toast("Saved", "ok"); toast("Saved", "ok"); toast("Other", "ok"); toast("Third", "ok"); return document.querySelectorAll("#toasts .toast").length; }), 2);
  console.log(`command center: ${firstLoad} API requests, ${loadMs} ms to first timeline (test server)`);
  assert.deepEqual(problems, []); await bc.close();
  for (const [lang, scheme, width, height] of [["en", "dark", 1280, 900], ["ar", "light", 1440, 900], ["ar", "dark", 1280, 900], ["en", "light", 1024, 768], ["ar", "light", 375, 812], ["en", "dark", 375, 812], ["en", "light", 1920, 1080], ["ar", "dark", 768, 1024], ["ar", "light", 320, 700]] as const) {
    const o = await open({ lang, scheme, w: width, h: height });
    await go(o.page, "/today", width < 760 ? ".wg-schedule .ag-item" : ".wg-schedule .tl-item");
    // the one patient in a chair is shown on first load
    await o.page.waitForSelector(".wg-patient .pt-who h3"); await o.page.waitForTimeout(500);
    assert.deepEqual(await axe(o.page, `today ${lang} ${scheme} ${width}`), []);
    assert.ok(await o.page.evaluate(() => document.documentElement.scrollWidth <= document.documentElement.clientWidth + 1), `no page overflow ${lang} ${width}`);
    if (shots) await o.page.screenshot({ path: `${shots}/cc-${lang}-${scheme}-${width}.png`, fullPage: true });
    assert.deepEqual(o.problems, []); await o.ctx.close();
  }
});

test("command center at scale and the new actions: 14 chairs in two branches, month view, move by drag and by form, saved cards, sterilizer load to unload", async (ctx) => {
  if (!ready) return ctx.skip("browser tooling not available");
  const adm = who.admin(s.orgId), fd = { ...who.viewer(s.orgId), permissions: ["dental.view", "dental.front_desk"] };
  for (let n = 5; n <= 14; n++) ok(await w.call(adm, "POST", "/v1/chairs", { chairId: `chair${n}`, branchId: n > 10 ? "b2" : "b1", label: `Chair ${n}` }));
  const at = (h: number) => clinicAt(1, h);
  const tomorrow = clinicDay(1);
  ok(await w.call(fd, "POST", "/v1/appointments", { appointmentId: "a-mv", patientRef: "p-ui", chairId: "chair5", dentistId: "dr-1", reason: "حشو", start: at(9).toISOString(), end: at(10).toISOString() }));
  const stored = async () => ok(await w.call(fd, "GET", `/v1/calendar?date=${tomorrow}&days=1`)).appointments.find((a: any) => a.id === "a-mv");
  const shots = process.env.KX_UI_SHOTS;
  const { page, problems, ctx: bc } = await open({ lang: "en", scheme: "light", w: 1440, h: 900 });
  let t0 = Date.now();
  await go(page, "/today", ".wg-schedule .tl-row");
  assert.equal(await page.locator(".tl-track[data-row]").count(), 14); console.log(`14 chairs: timeline in ${Date.now() - t0} ms`);
  const inB2 = ok(await w.call(fd, "GET", `/v1/calendar?date=${tomorrow}&days=1`)).chairs.filter((c: any) => c.branchId === "b2").length; await page.selectOption(".wg-branch", "b2"); assert.equal(await page.locator(".tl-track[data-row]").count(), inB2); await page.selectOption(".wg-branch", "");
  if (shots) await page.screenshot({ path: `${shots}/cc-14-chairs.png` });
  // month: counts per day, a day opens the day view
  await page.click('.wg-tools button:has-text("Month")'); await page.waitForSelector(".month-grid");
  assert.ok((await page.locator(".month-day").count()) >= 28); assert.deepEqual(await axe(page, "month"), []);
  if (shots) await page.screenshot({ path: `${shots}/cc-month.png` });
  if (!(await page.locator(`.month-day[data-date="${tomorrow}"]`).count())) await page.click('.wg-tools button[aria-label="Next"]');
  await page.click(`.month-day[data-date="${tomorrow}"]`); await page.waitForSelector('.tl-item[data-id="a-mv"]');
  assert.equal(await page.locator('.wg-tools button[data-v="1"]').first().getAttribute("aria-pressed"), "true");
  // drag to another chair and one hour later; nothing is saved until confirmed
  const drag = async () => {
    const item = page.locator('.tl-item[data-id="a-mv"]'); await item.evaluate((el: any) => el.scrollIntoView({ block: "center", inline: "center" }));
    const box = (await item.boundingBox())!; const row = (await page.locator('.tl-track[data-row="chair6"]').boundingBox())!;
    const hour = box.width; // the visit lasts one hour
    await page.mouse.move(box.x + 20, box.y + box.height / 2); await page.mouse.down(); await page.mouse.move(box.x + 20 + hour, row.y + row.height / 2, { steps: 8 }); await page.mouse.up();
    await page.waitForSelector(".modal");
  };
  await drag(); await page.click('.modal button:has-text("Cancel")'); assert.equal((await stored()).chairId, "chair5", "cancelling saves nothing"); await page.waitForTimeout(800); // cancelling redraws the line
  await drag(); assert.deepEqual(await axe(page, "move confirm"), []); await page.click('.modal button.btn:not(.ghost):has-text("Move")'); await page.waitForSelector("text=Visit moved");
  let a = await stored(); assert.equal(a.chairId, "chair6"); assert.equal(new Date(a.start).getTime(), at(10).getTime(), "one hour later");
  // the same move without a pointer, from the patient card; the server refuses a busy chair with its reason
  await page.waitForSelector('.tl-item[data-id="a-mv"]'); await page.click('.tl-item[data-id="a-mv"]'); await page.click('.wg-patient button:has-text("Move")');
  await page.selectOption(".modal select", "chair7"); await page.fill('.modal input[type="time"]', "03:00"); await page.click('.modal button.btn:not(.ghost):has-text("Move")'); await page.waitForSelector("text=/outside|opening|hours/i");
  assert.equal((await stored()).chairId, "chair6");
  // saved cards: hide recall, move sterilization first, reload
  await go(page, "/today", ".wg-recall");
  await page.click('button:has-text("Customize cards")'); await page.waitForSelector(".modal .queue"); assert.deepEqual(await axe(page, "customize"), []);
  await page.getByRole("checkbox", { name: "Recall" }).uncheck(); await page.getByRole("button", { name: "Move up: Sterilization" }).click(); await page.click('.modal button:has-text("Save")');
  await page.waitForSelector(".wg-recall", { state: "detached" });
  await page.reload(); await page.waitForSelector(".cc-cards .wg-steril");
  assert.equal(await page.locator(".wg-recall").count(), 0, "the choice is kept");
  assert.match((await page.locator(".cc-cards > *").first().getAttribute("class"))!, /wg-steril/);
  await page.click('button:has-text("Customize cards")'); await page.click('.modal button:has-text("Use the default")'); await page.waitForSelector(".wg-recall");
  assert.deepEqual(problems.filter((p) => !p.includes("409")), []); await bc.close(); // the one 409 is the refused move above
  // sterilizer: start a load, record its results, record the unload
  const as = { ...who.assistant(s.orgId) };
  const o = await open({ lang: "en", scheme: "light", w: 1280, h: 900 });
  await go(o.page, "/sterilization", 'button:has-text("Start a load")');
  await o.page.evaluate((v: string) => sessionStorage.setItem("kd_token", v), w.tokens.sign(as, 3600)); await o.page.reload(); await o.page.waitForSelector('button:has-text("Start a load")');
  await o.page.click('button:has-text("Start a load")'); await o.page.getByLabel("Sterilizer", { exact: false }).first().fill("AC-9"); await o.page.fill('.modal input[type="number"]', "1"); await o.page.click('.modal button.btn:not(.ghost)');
  await o.page.waitForSelector("text=Running loads"); assert.deepEqual(await axe(o.page, "sterilization running"), []);
  await o.page.click('button:has-text("Record results")'); await o.page.locator('.modal input[type="number"]').nth(1).fill("134"); await o.page.locator('.modal input[type="number"]').nth(2).fill("5"); await o.page.click('.modal button.btn:not(.ghost)');
  await o.page.waitForSelector("text=Running loads", { state: "detached" });
  await o.page.locator("tr", { hasText: "AC-9" }).getByRole("button", { name: "Record unload" }).click();
  await o.page.waitForSelector('tr:has-text("AC-9") >> text=/Unloaded/');
  assert.deepEqual(o.problems, []); await o.ctx.close();
  // Arabic, right to left: a drag toward the end of the line is still later
  const r = await open({ lang: "ar", scheme: "dark", w: 1440, h: 900 });
  await go(r.page, "/today", ".wg-schedule .tl-row");
  await r.page.fill('.wg-schedule input[type="date"]', tomorrow); await r.page.waitForSelector('.tl-item[data-id="a-mv"]');
  const item = r.page.locator('.tl-item[data-id="a-mv"]'); await r.page.waitForTimeout(500); await item.evaluate((el: any) => el.scrollIntoView({ block: "center", inline: "center" })); const box = (await item.boundingBox())!;
  const before = new Date((await stored()).start).getTime();
  await r.page.mouse.move(box.x + box.width / 2, box.y + box.height / 2); await r.page.mouse.down(); await r.page.mouse.move(box.x - box.width / 2, box.y + box.height / 2, { steps: 8 }); await r.page.mouse.up();
  await r.page.waitForSelector(".modal"); await r.page.click(".modal button.btn:not(.ghost)"); await r.page.waitForTimeout(800); assert.equal(new Date((await stored()).start).getTime(), before + 3_600_000);
  assert.deepEqual(r.problems, []); await r.ctx.close();
});

test("3D teeth: generic model with credit, mirrors the chart selection both ways, missing teeth are said so, axe-clean", async (ctx) => {
  if (!ready) return ctx.skip("browser tooling not available");
  const { page, problems, ctx: bc } = await open({ lang: "en", scheme: "light", w: 1280, h: 900 });
  await go(page, "/patients/p-ui/chart?tooth=16", ".odo-svg");
  await page.click('button:has-text("Show 3D teeth")');
  const gl = await page.evaluate(() => !!document.createElement("canvas").getContext("webgl"));
  if (!gl) { await page.waitForSelector("text=3D detail unavailable"); await bc.close(); return; }
  await page.waitForSelector(".t3d-canvas[aria-label*='Tooth 16']");
  assert.match(await page.locator(".t3d").innerText(), /BodyParts3D[\s\S]*|not this patient/);
  const shots = process.env.KX_UI_SHOTS;
  if (shots) await page.locator(".t3d").screenshot({ path: `${shots}/t3d-front.png` });
  // the picture picks a tooth: the middle of the front view is an incisor
  await page.locator(".t3d-canvas").evaluate((el: any) => el.scrollIntoView({ block: "center" }));
  const box = (await page.locator(".t3d-canvas").boundingBox())!;
  let picked = "";
  for (const [dx, dy] of [[-12, -30], [12, -30], [-12, 30], [12, 30], [-40, -30], [40, 30]]) {
    await page.mouse.click(box.x + box.width / 2 + dx!, box.y + box.height / 2 + dy!);
    const label = (await page.locator(".t3d-canvas").getAttribute("aria-label"))!; picked = /Tooth (\d+)/.exec(label)?.[1] ?? "";
    if (picked && picked !== "16") break;
  }
  assert.match(picked, /^[1-4][1-7]$/); assert.notEqual(picked, "16"); await page.waitForSelector(`g.tooth[data-fdi="${picked}"][aria-pressed="true"], g.tooth[data-fdi="${picked}"].selected`);
  // the chart picks too, including a tooth the model does not have and a missing one
  await page.click('g.tooth[data-fdi="18"] .num'); await page.waitForSelector("text=no 3D model for tooth 18");
  await page.click('g.tooth[data-fdi="36"] .num'); await page.waitForSelector("text=Tooth 36 is charted as missing");
  await page.click('.t3d button:has-text("Upper arch")'); if (shots) await page.locator(".t3d").screenshot({ path: `${shots}/t3d-upper.png` });
  assert.deepEqual(await axe(page, "3d"), []);
  await page.click('button:has-text("Hide 3D teeth")'); assert.equal(await page.locator(".t3d-canvas").count(), 0);
  assert.deepEqual(problems, []); await bc.close();
});

test("very wide screens and reduced motion: no stretched or overflowing layout at 2560, no animation when the person asks for less", async (ctx) => {
  if (!ready) return ctx.skip("browser tooling not available");
  const o = await open({ lang: "en", scheme: "light", w: 2560, h: 1300 });
  await o.page.emulateMedia({ reducedMotion: "reduce" });
  await go(o.page, "/today", ".wg-schedule .tl-row");
  assert.ok(await o.page.evaluate(() => document.documentElement.scrollWidth <= document.documentElement.clientWidth + 1));
  assert.equal(await o.page.evaluate(() => document.getAnimations().filter((a: any) => a.playState === "running").length), 0, "nothing keeps moving");
  if (process.env.KX_UI_SHOTS) await o.page.screenshot({ path: `${process.env.KX_UI_SHOTS}/cc-2560.png` });
  for (const path of ["/command", "/reports", "/sterilization", "/settings"]) await go(o.page, path);
  assert.deepEqual(o.problems, []); await o.ctx.close();
});

test("clinical orientation in Arabic (W234-F08): the odontogram, the periodontal chart and the 3D teeth keep the patient's right on the viewer's left; nothing tagged is mirrored", async (ctx) => {
  if (!ready) return ctx.skip("browser tooling not available");
  const dr = who.dentist(s.orgId);
  ok(await w.call(dr, "POST", "/v1/perio", { perioId: "perio-orient", patientRef: "p-ui" }));
  const geometry = async (lang: "en" | "ar") => {
    const { page, problems, ctx: bc } = await open({ lang, scheme: "light", w: 1280, h: 900 });
    await go(page, "/patients/p-ui/chart", ".odo-svg");
    const x = (fdi: number) => page.locator(`g.tooth[data-fdi="${fdi}"]`).evaluate((n: Element) => Math.round(n.getBoundingClientRect().left));
    const dir = await page.locator(".odo-svg").getAttribute("data-clinical-orientation");
    const odo = { dir, "18": await x(18), "11": await x(11), "21": await x(21), "28": await x(28), "48": await x(48), "38": await x(38), html: await page.getAttribute("html", "dir"), svgDir: await page.locator(".odo-svg").evaluate((n: Element) => getComputedStyle(n).direction) };
    const tagged = await page.evaluate(() => [...document.querySelectorAll("[data-clinical-orientation]")].map((n) => { let m = false; for (let e: Element | null = n; e; e = e.parentElement) { const t = getComputedStyle(e).transform; if (t !== "none") { const q = new DOMMatrixReadOnly(t); if (q.a * q.d - q.b * q.c < 0) m = true; } } return { id: n.getAttribute("data-clinical-orientation"), dir: getComputedStyle(n).direction, mirrored: m }; }));
    await go(page, "/patients/p-ui/perio", ".perio");
    const perio = await page.evaluate(() => { const th = [...document.querySelectorAll(".perio thead th")].map((n) => Math.round(n.getBoundingClientRect().left)); return { cols: th, ordered: th.every((v, i) => i === 0 || v > th[i - 1]!), dir: getComputedStyle(document.querySelector(".perio")!).direction, mirrored: (() => { const t = getComputedStyle(document.querySelector(".perio")!).transform; return t !== "none"; })() }; });
    assert.deepEqual(problems, []); await bc.close();
    return { odo, tagged, perio };
  };
  const en = await geometry("en"), ar = await geometry("ar");
  for (const g of [en, ar]) {
    assert.equal(g.odo.dir, "odontogram"); assert.equal(g.odo.svgDir, "ltr");
    assert.ok(g.odo["18"] < g.odo["11"] && g.odo["11"] < g.odo["21"] && g.odo["21"] < g.odo["28"], "upper arch reads 18..11 | 21..28 from the viewer's left to right");
    assert.ok(g.odo["48"] < g.odo["38"], "lower arch: 48 on the viewer's left, 38 on the right");
    assert.deepEqual(g.tagged.filter((t: any) => t.mirrored || t.dir !== "ltr"), [], "tagged clinical content is LTR and not reflected");
    assert.equal(g.perio.dir, "ltr"); assert.equal(g.perio.ordered, true, "perio site columns keep their order"); assert.equal(g.perio.mirrored, false);
  }
  assert.equal(ar.odo.html, "rtl", "the page itself is right-to-left in Arabic");
  assert.equal(en.odo["18"] < en.odo["11"], ar.odo["18"] < ar.odo["11"], "same left-to-right tooth order in both languages");
});
