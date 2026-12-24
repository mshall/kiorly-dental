import test from "node:test";
import assert from "node:assert/strict";
import { readdirSync, readFileSync, statSync } from "node:fs";
import { join } from "node:path";
import { fileURLToPath } from "node:url";

// Clinical-orientation guard for the Dental staff web (W284, W234-F08). Tooth position (patient's right on the viewer's left), the periodontal chart's site order
// and the 3D teeth are clinical laterality: they are never mirrored, rotated or re-ordered by a right-to-left language. Same contract as the shared package
// (`kiorly-ui-components` docs/CLINICAL-ORIENTATION.md): tagged content carries data-clinical-orientation and is left-to-right (dir="ltr"; on SVG, where dir has no effect, the direction presentation attribute), only data-flip-rtl or the listed direction glyphs mirror.
// The browser half (real positions in Arabic) is apps/dental-api/test/web.e2e.test.ts. This is not clinical validation.
const PUBLIC = fileURLToPath(new URL("../apps/dental-web/public/", import.meta.url));
const walk = (d: string): string[] => readdirSync(d).flatMap((n) => { const p = join(d, n); return statSync(p).isDirectory() ? walk(p) : [p]; });
const files = walk(PUBLIC).filter((f) => /\.(css|js)$/.test(f) && !f.endsWith(".test.ts"));
const MIRROR = /scaleX\(\s*-|scale\(\s*-|scale\s*:\s*-|rotate\(\s*180|rotateY|rotate\s*:\s*180|writing-mode\s*:\s*vertical/;
// reviewed exceptions: direction glyphs (previous/next arrows), never clinical content
const EXCEPTIONS: Record<string, string> = { '[dir="rtl"] .dirflip': "previous/next day arrows on the schedule date stepper" };

test("no stylesheet or script mirrors or rotates anything except the reviewed direction glyphs", () => {
  const offenders: string[] = []; const seen: string[] = [];
  for (const f of files) {
    const src = readFileSync(f, "utf8");
    if (f.endsWith(".css")) {
      for (const m of src.matchAll(/([^{}]+)\{([^{}]*)\}/g)) {
        const [, selectors = "", body = ""] = m;
        if (!MIRROR.test(body)) continue;
        for (const sel of selectors.split(",").map((s) => s.replace(/\/\*[\s\S]*?\*\//g, "").trim()).filter(Boolean)) { seen.push(sel); if (!(sel in EXCEPTIONS) && !/\[data-flip-rtl\]$/.test(sel)) offenders.push(`${f}: ${sel}`); }
      }
    } else if (MIRROR.test(src)) offenders.push(`${f}: mirroring or rotation in script`);
  }
  assert.deepEqual(offenders, []);
  assert.ok(seen.includes('[dir="rtl"] .dirflip'), "the scan really found the known exception (it is not vacuous)");
});

test("the guard fires: a rule that mirrors tagged clinical content is an offender", () => {
  const rule = '[dir="rtl"] [data-clinical-orientation] { transform: scaleX(-1); }';
  const [, sel = "", body = ""] = /([^{}]+)\{([^{}]*)\}/.exec(rule) ?? [];
  assert.ok(MIRROR.test(body) && !(sel.trim() in EXCEPTIONS));
});

test("the odontogram, the periodontal chart and the 3D teeth are tagged and stay left-to-right", () => {
  const read = (f: string) => readFileSync(join(PUBLIC, f), "utf8");
  assert.match(read("js/odontogram.js"), /h\("svg", \{ class: "odo-svg", direction: "ltr", "data-clinical-orientation": "odontogram"/);
  assert.match(read("js/views/perio.js"), /class: "perio", dir: "ltr", "data-clinical-orientation": "perio-chart"/);
  assert.match(read("js/widgets/teeth3d.js"), /class: "t3d-canvas", dir: "ltr", "data-clinical-orientation": "teeth3d"/);
});

test("odontogram keyboard follows the drawing: ArrowRight goes to the viewer's right in every language", () => {
  const src = readFileSync(join(PUBLIC, "js/odontogram.js"), "utf8");
  assert.match(src, /const rtl = false;/);
  assert.doesNotMatch(src, /lang\(\) === "ar"[^;]*ArrowRight|dir === "rtl"/);
});
