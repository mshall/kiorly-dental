// Architecture fitness for kiorly-dental (three-layer model, ADR-074): layer 1 the Dental domain engine -> layer 2 KVF (the versioned
// @kiorly/vertical-framework package) -> (ports to) layer 3 shared engines (@kiorex/engines). Since the repository split, nothing here may reach
// into Radiology: shared code comes only from versioned packages.
import test from "node:test";
import assert from "node:assert/strict";
import { readdirSync, readFileSync, statSync } from "node:fs";
import { dirname, join, relative, resolve } from "node:path";

const ROOT = resolve(import.meta.dirname, "..");
const walk = (d: string): string[] => readdirSync(d).flatMap((f) => { const p = join(d, f); return f === "node_modules" ? [] : statSync(p).isDirectory() ? walk(p) : [p]; });
const sources = (dir: string) => walk(join(ROOT, dir)).filter((f) => f.endsWith(".ts"));
const stripTemplates = (src: string) => src.replace(/`(?:\\.|[^`\\])*`/gs, "``");
const imports = (file: string): string[] => [...stripTemplates(readFileSync(file, "utf8")).matchAll(/(?:from|import)\s+["']([^"']+)["']/g)].map((m) => m[1] as string);
const DOMAIN = "packages/dental-domain/src";
const FORBIDDEN_RUNTIME = [/^@prisma\//, /^pg$/, /^@nestjs\//, /^express$/, /^axios$/, /^node:(http|https|net|dgram|child_process)$/, /^@aws-sdk\//];

test("the domain engine (layer 1) imports only itself, node builtins and KVF", () => {
  for (const f of sources(DOMAIN)) for (const i of imports(f)) assert.ok(i.startsWith("./") || i.startsWith("node:") || i === "@kiorly/vertical-framework", `${relative(ROOT, f)} imports ${i}`);
});

test("no I/O, database, web-framework or cloud-SDK imports in the domain engine", () => {
  for (const f of sources(DOMAIN)) for (const i of imports(f)) for (const re of FORBIDDEN_RUNTIME) assert.ok(!re.test(i), `${relative(ROOT, f)} imports ${i}`);
});

test("nothing reaches into Radiology or outside this repository: no @kiorly/radiology-* import and no relative path above the repository", () => {
  for (const dir of ["packages", "apps/dental-api/src", "apps/dental-api/test", "apps/dental-api/scripts", "scripts", "test"]) for (const f of sources(dir)) for (const i of imports(f)) {
    assert.ok(!/^@kiorly\/(radiology|edge-gateway|interop-fhir|radiology-adapters)/.test(i), `${relative(ROOT, f)} imports ${i}`);
    if (i.startsWith(".")) assert.ok(resolve(dirname(f), i).startsWith(ROOT + "/"), `${relative(ROOT, f)} imports ${i} outside the repository`);
  }
});

test("no circular imports inside the domain engine", () => {
  const files = sources(DOMAIN); const graph = new Map<string, string[]>();
  for (const f of files) graph.set(f, imports(f).filter((i) => i.startsWith("./")).map((i) => resolve(dirname(f), i)));
  const state = new Map<string, 1 | 2>();
  const visit = (n: string, trail: string[]) => {
    if (state.get(n) === 2) return;
    assert.notEqual(state.get(n), 1, `cycle: ${[...trail, n].map((x) => relative(ROOT, x)).join(" -> ")}`);
    state.set(n, 1); for (const m of graph.get(n) ?? []) visit(m, [...trail, n]); state.set(n, 2);
  };
  for (const f of files) visit(f, []);
});

test("the vertical package has a manifest and a test that runs the conformance suite", () => {
  assert.ok(readFileSync(join(ROOT, DOMAIN, "manifest.ts"), "utf8").includes("VerticalManifest"));
  assert.ok(walk(join(ROOT, "packages/dental-domain/test")).map((f) => readFileSync(f, "utf8")).join("\n").includes("runConformance"));
});

test("no tax-authority integration (ADR-011) and no clinical-AI enabling anywhere in source", () => {
  for (const dir of [DOMAIN, "apps/dental-api/src"]) for (const f of sources(dir)) {
    const s = readFileSync(f, "utf8");
    assert.ok(!/\b(ZATCA|e-?invoic(e|ing)\s+submi|ETA\s+portal)\b/i.test(s), `${relative(ROOT, f)} references a tax authority`);
    assert.ok(!/clinicalAiDefault:\s*"ENABLED"/.test(s), `${relative(ROOT, f)} enables clinical AI`);
  }
});

test("domain events are never raw PHI-bearing: event contracts list only id-like fields", () => {
  const s = readFileSync(join(ROOT, DOMAIN, "events.ts"), "utf8"); const block = s.slice(s.indexOf("DENTAL_EVENTS"), s.indexOf("as const"));
  for (const bad of ["patientName", "dob", "phone", "findings", "impression", "note", "probingDepth", "surfaces"]) assert.ok(!block.includes(`"${bad}"`), `event contract carries ${bad}`);
});
