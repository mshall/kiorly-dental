#!/usr/bin/env node
// Code-derived feature inventory for Kiorly Dental staff web (the denominator for the feature-to-guide matrix). Independent of the guides.
// Heuristic, line based: an "action row" is a button or link in apps/dental-web/public/js/views whose visible text is a locale key t("..") (or a form/dialog title).
// Also records the NAV table (route, permission, flag) from main.js and the API route table size from http.ts. Output: Docs/guides/dental/inventory.json
import { readFileSync, writeFileSync, readdirSync, mkdirSync } from "node:fs";
import { join, relative, dirname } from "node:path";
import { fileURLToPath } from "node:url";
const ROOT = join(dirname(fileURLToPath(import.meta.url)), "..", "..");
const VIEWS = join(ROOT, "apps/dental-web/public/js/views");
const main = readFileSync(join(ROOT, "apps/dental-web/public/js/main.js"), "utf8");
const navSrc = main.slice(main.indexOf("const NAV = ["), main.indexOf("];", main.indexOf("const NAV = [")));
const nav = [...navSrc.matchAll(/\["([a-z]+)", "([a-z]+)", "([a-z_.]+)"(?:, "([a-z_.]+)")?\]/g)].map((m) => ({ route: `#/${m[1]}`, labelKey: `nav.${m[1]}`, perm: m[3], flag: m[4] ?? null }));
const tabsSrc = readFileSync(join(VIEWS, "patients.js"), "utf8").match(/const TABS = \[(.*)\];/)[1];
const tabs = [...tabsSrc.matchAll(/\["([a-z]+)", "(tab\.[a-z]+)"(?:, "([a-z_.]+)")?\]/g)].map((m) => ({ route: `#/patients/<ref>/${m[1]}`, labelKey: m[2], perm: m[3] ?? null }));
const rows = [];
for (const f of readdirSync(VIEWS).filter((x) => x.endsWith(".js")).sort()) {
  const rel = relative(ROOT, join(VIEWS, f)); const lines = readFileSync(join(VIEWS, f), "utf8").split("\n");
  lines.forEach((ln, i) => {
    const L = ln.replace(/=>/g, "=@");
    for (const m of L.matchAll(/\bt\(\s*"([A-Za-z0-9_.]+)"\s*\)/g)) {
      const before = L.slice(0, m.index); let kind = null;
      const btn = [...before.matchAll(/h\("(button|a)",\s*\{/g)].pop();
      if (btn) { const seg = before.slice(btn.index); const close = seg.indexOf("}"); const rest = close >= 0 ? seg.slice(close + 1) : ""; if (close >= 0 && /^\s*,\s*(?:icon\([^)]*\)\s*,\s*)?$/.test(rest) ) kind = btn[1] === "a" ? "link" : "button"; }
      if (!kind && /\btitle:\s*$/.test(before)) kind = "dialog";
      if (!kind && /\bsubmitLabel:\s*$/.test(before)) kind = "button";
      if (!kind && /\bconfirmLabel:\s*$/.test(before)) kind = "button";
      if (!kind) continue;
      const ctx = [lines[i - 1] ?? "", ln].join(" ");
      const idx = m.index; const near = L.slice(Math.max(0, idx - 700), idx);
      rows.push({ file: rel, line: i + 1, kind, labelKey: m[1], perms: [...new Set([...near.matchAll(/app\.can\("([a-z_.]+)"\)/g)].map((x) => x[1]))].slice(-3), flags: [...new Set([...near.matchAll(/app\.flag\("([a-z_.]+)"\)/g)].map((x) => x[1]))].slice(-2), api: [...new Set([...ctx.matchAll(/(?:post|put|get)\(\s*[`"](\/v1\/[^`"]+)/g)].map((x) => x[1]))] });
    }
  });
}
const uniq = new Map(); for (const r of rows) { const id = `${r.file}::${r.labelKey}`; if (!uniq.has(id)) uniq.set(id, r); }
const http = readFileSync(join(ROOT, "apps/dental-api/src/http.ts"), "utf8");
const apiRoutes = [...http.matchAll(/^\s*(r|w)\("(\/v1\/[^"]+)"/gm)].length;
const out = { generatedFrom: "apps/dental-web/public/js/views/*.js", method: "line-based regex over h(button|a) and dialog/confirm/submit labels; NAV and TABS tables parsed from main.js and patients.js", apiRouteCountHttpTs: apiRoutes, nav, patientTabs: tabs, actionRows: [...uniq.values()].sort((a, b) => (a.file + String(a.line).padStart(5, "0")).localeCompare(b.file + String(b.line).padStart(5, "0"))) };
const dir = join(ROOT, "docs/guides/dental"); mkdirSync(dir, { recursive: true });
writeFileSync(join(dir, "inventory.json"), JSON.stringify(out, null, 1) + "\n");
console.log(JSON.stringify({ nav: nav.length, tabs: tabs.length, apiRoutes, actionRows: out.actionRows.length }));
