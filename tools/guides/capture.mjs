// Local capture for the visual guides: drives the Dental web app against a private synthetic stack with Playwright.
// Usage: node tools/guides/capture.mjs <baseUrl> <playwright-module-path>. Needs the seeded demo clinic (apps/dental-api `npm run seed`). No real data.
import { writeFileSync, mkdirSync } from "node:fs";
import { join, resolve } from "node:path";
const [BASE, PW] = [process.argv[2], process.argv[3]];
const { chromium } = await import(PW);
const OUT = resolve(import.meta.dirname, "../../docs/guides/dental/capture"); mkdirSync(OUT, { recursive: true });
const SHOTS = [
  { id: "d-chart-en", task: "d-chart-navigate", role: "dentist", lang: "en", hash: "#/patients/p-001/chart", wait: "[role=tablist], .tabs, main" },
  { id: "d-chart-ar", task: "d-chart-navigate", role: "dentist", lang: "ar", hash: "#/patients/p-001/chart" },
  { id: "d-plan-en", task: "d-plan-build", role: "dentist", lang: "en", hash: "#/patients/p-001/plans" },
  { id: "d-plan-ar", task: "d-plan-build", role: "dentist", lang: "ar", hash: "#/patients/p-001/plans" },
  { id: "d-billing-en", task: "d-billing-balance", role: "billing", lang: "en", hash: "#/patients/p-001/billing" },
  { id: "d-billing-ar", task: "d-billing-balance", role: "billing", lang: "ar", hash: "#/patients/p-001/billing" },
];
const browser = await chromium.launch(); const report = [];
for (const s of SHOTS) {
  const tok = (await (await fetch(`${BASE}/v1/auth/dev-login`, { method: "POST", headers: { "content-type": "application/json" }, body: JSON.stringify({ orgSlug: "demo-dental", role: s.role }) })).json()).token;
  const ctx = await browser.newContext({ viewport: { width: 1360, height: 900 }, locale: s.lang });
  await ctx.addInitScript(([t, l]) => { try { sessionStorage.setItem("kd_token", t); localStorage.setItem("kd_lang", l); } catch {} }, [tok, s.lang]);
  const page = await ctx.newPage(); const errs = []; page.on("pageerror", (e) => errs.push(String(e).slice(0, 120)));
  await page.goto(`${BASE}/app/${s.hash}`); await page.waitForLoadState("networkidle"); await page.waitForTimeout(800);
  const raw = `${s.id}.png`; await page.screenshot({ path: join(OUT, raw) });
  // numbered callouts: the visible tabs and primary buttons, read from the real DOM; the overlay is injected only for the annotated copy
  const marks = await page.evaluate(() => [...document.querySelectorAll("main [role=tab], main button, main .tabs a")].filter((e) => e.offsetParent && e.getBoundingClientRect().width > 0).slice(0, 8).map((e, i) => { const r = e.getBoundingClientRect(); return { n: i + 1, label: (e.textContent || "").trim().slice(0, 40), x: Math.round(r.x), y: Math.round(r.y), w: Math.round(r.width), h: Math.round(r.height) }; }));
  await page.evaluate((m) => { for (const c of m) { const d = document.createElement("div"); d.className = "kfb-callout"; d.textContent = c.n; Object.assign(d.style, { position: "fixed", left: `${c.x - 8}px`, top: `${c.y - 8}px`, width: "20px", height: "20px", borderRadius: "50%", background: "#d6336c", color: "#fff", font: "bold 12px sans-serif", display: "flex", alignItems: "center", justifyContent: "center", zIndex: 99999 }); document.body.append(d); } }, marks);
  await page.screenshot({ path: join(OUT, `${s.id}.annotated.png`) });
  const title = await page.title(); report.push({ ...s, file: raw, annotated: `${s.id}.annotated.png`, viewport: "1360x900", pageTitle: title, callouts: marks, pageErrors: errs, result: errs.length ? "CAPTURED_WITH_PAGE_ERRORS" : "CAPTURED" });
  await ctx.close();
}
await browser.close();
writeFileSync(join(OUT, "captures.json"), JSON.stringify(report, null, 1));
console.log(report.map((r) => `${r.id} ${r.result} callouts=${r.callouts.length} "${r.pageTitle}"`).join("\n"));
