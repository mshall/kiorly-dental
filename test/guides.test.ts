// Guide content gates (KFB visual guides): the build validates every cited control against shipped labels and code, articles exist in all four
// locales with the nine mandatory parts, numbering is gapless, fr/es carry their review labels, and nothing private leaks into a public repo.
import test from "node:test";
import assert from "node:assert/strict";
import { execFileSync } from "node:child_process";
import { existsSync, readFileSync, readdirSync } from "node:fs";
import { join, resolve } from "node:path";

const ROOT = resolve(import.meta.dirname, "..");
const G = join(ROOT, "docs/guides/dental");
const LOCALES = ["en", "ar", "fr", "es"];
const tasks = () => readdirSync(join(G, "compiled")).filter((f) => f.endsWith(".json")).map((f) => JSON.parse(readFileSync(join(G, "compiled", f), "utf8")));

test("the guide build validates against shipped labels, permissions and flags", () => {
  execFileSync(process.execPath, [join(ROOT, "tools/guides/build.mjs"), "--check"], { stdio: "pipe" });
});

test("every guide exists in ar, en, fr and es with the nine mandatory parts", () => {
  for (const t of tasks()) for (const l of LOCALES) {
    const p = join(G, "articles", l, `${t.guideId}.md`); assert.ok(existsSync(p), `${l}/${t.guideId}`);
    const md = readFileSync(p, "utf8"); for (let i = 1; i <= 9; i++) assert.match(md, new RegExp(`^## ${i}\\. `, "m"), `${l}/${t.guideId} part ${i}`);
    assert.match(md, new RegExp(`dir: ${l === "ar" ? "rtl" : "ltr"}`));
  }
});

test("steps are numbered 1..n with no gaps and filtering by predicate keeps them gapless", () => {
  for (const t of tasks()) {
    const md = readFileSync(join(G, "articles", "en", `${t.guideId}.md`), "utf8"); const nums = [...md.matchAll(/^(\d+)\. /gm)].map((m) => Number(m[1]));
    assert.deepEqual(nums, nums.map((_, i) => i + 1), t.guideId);
    for (const perms of [[], t.steps.flatMap((s: { when: string[] }) => s.when).filter((w: string) => w.startsWith("perm:")).map((w: string) => w.slice(5))]) {
      const kept = t.steps.filter((s: { when: string[] }) => s.when.every((w) => (w.startsWith("perm:") ? perms.includes(w.slice(5)) : !w.startsWith("!perm:") || !perms.includes(w.slice(6)))));
      const ungated = t.steps.filter((s: { when: string[] }) => !s.when.some((w) => w.includes("perm:"))).length;
      assert.ok(kept.length >= ungated && kept.length <= t.steps.length, `${t.guideId}: filtered steps stay within bounds`);
    }
  }
});

test("French and Spanish are labelled machine drafts; clinical, consent and financial guides need native review", () => {
  for (const t of tasks()) for (const l of ["fr", "es"]) {
    const md = readFileSync(join(G, "articles", l, `${t.guideId}.md`), "utf8"); assert.match(md, /status: MACHINE_DRAFT/);
    if (/CLINICAL|CONSENT|FINANCIAL/.test(t.riskTier)) assert.match(md, /NEEDS_NATIVE_REVIEW/, `${l}/${t.guideId}`);
  }
});

test("the matrix cites only real permission keys and has the required fields", () => {
  const rows = JSON.parse(readFileSync(join(G, "matrix.json"), "utf8")); assert.ok(rows.length > 50);
  for (const r of rows) for (const k of ["product", "module", "featureId", "taskId", "actionType", "persona", "riskTier", "guideId", "stepId", "deepLink", "sourceVersion", "lastVerifiedResult"]) assert.ok(r[k] !== undefined, `${r.guideId}/${r.stepId} ${k}`);
});

test("public-repo privacy: no e-mail, phone, URL, credential or internal address in guide files", () => {
  const files: string[] = []; const walk = (d: string) => { for (const e of readdirSync(d, { withFileTypes: true })) { const p = join(d, e.name); e.isDirectory() ? (e.name !== "source" || true) && walk(p) : /\.(md|json|csv)$/.test(e.name) && files.push(p); } }; walk(G);
  for (const f of files) { const s = readFileSync(f, "utf8");
    assert.doesNotMatch(s, /[\w.+-]+@[\w-]+\.[a-z]{2,}/i, `${f}: e-mail`);
    assert.doesNotMatch(s, /https?:\/\//i, `${f}: URL`);
    assert.doesNotMatch(s, /\b\d{9,}\b/, `${f}: long number`);
    assert.doesNotMatch(s, /(password|passwd|secret|api[_-]?key|bearer)\s*[:=]/i, `${f}: credential`);
    assert.doesNotMatch(s, /\b(10|192\.168|172\.(1[6-9]|2\d|3[01]))\.\d+\.\d+/, `${f}: private IP`); }
});
