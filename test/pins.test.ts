// Versioned dependencies (dental repository split): every shared piece is a pinned, vendored tarball, the installed package is the pinned one, the domain and
// the API pin the same KVF, the contracts pin lags the contracts index by at most one minor (G-P1-01), and the pay contract stays ^1.3.0 (G7, kiorly-pay-compat).
import test from "node:test";
import assert from "node:assert/strict";
import { execFileSync } from "node:child_process";
import { createRequire } from "node:module";
import { existsSync, readFileSync, readdirSync } from "node:fs";
import { dirname, join, resolve } from "node:path";

const ROOT = resolve(import.meta.dirname, "..");
const deps = (p: string) => JSON.parse(readFileSync(join(ROOT, p, "package.json"), "utf8")).dependencies as Record<string, string>;
const api = deps("apps/dental-api"), dom = deps("packages/dental-domain");
const ver = (spec: string, name: string) => new RegExp(`${name}-(\\d+\\.\\d+\\.\\d+)\\.tgz$`).exec(spec)?.[1];
const installed = (pkg: string) => JSON.parse(readFileSync(join(ROOT, "node_modules", pkg, "package.json"), "utf8")).version as string;

test("each shared package is a vendored tarball and the installed version is the pinned one", () => {
  for (const [pkg, file] of [["@kiorex/contracts", "kiorex-contracts"], ["@kiorex/engines", "kiorex-engines"], ["@kiorex/pay-contract", "kiorex-pay-contract"], ["@kiorex/erx-core", "kiorex-erx-core"], ["@kiorly/vertical-framework", "kiorly-vertical-framework"]] as const) {
    const v = ver(api[pkg] ?? "", file); assert.ok(v, `${pkg} is pinned to a vendored tarball`);
    assert.ok(readdirSync(join(ROOT, "vendor")).includes(`${file}-${v}.tgz`), `${file}-${v}.tgz is in vendor/`);
    assert.equal(installed(pkg), v, `${pkg}: installed ${installed(pkg)} is not the pinned ${v}`);
  }
});

test("the domain engine and the API pin the same KVF", () => assert.equal(dom["@kiorly/vertical-framework"], api["@kiorly/vertical-framework"]));

test("the contracts pin lags the contracts index by at most one minor", (t) => {
  const dir = [process.env.KX_CONTRACTS_DIR, join(ROOT, "..", "kiorex-contracts"), join(ROOT, "..", "..", "kiorex-contracts")].find((x) => x && existsSync(join(x, "package.json")));
  if (!dir) return t.skip("no kiorex-contracts checkout beside the repository (set KX_CONTRACTS_DIR)");
  const index = JSON.parse(readFileSync(join(dir, "package.json"), "utf8")).version as string; const pin = ver(api["@kiorex/contracts"]!, "kiorex-contracts")!;
  const [im, in_] = index.split(".").map(Number) as [number, number]; const [pm, pn] = pin.split(".").map(Number) as [number, number];
  assert.equal(pm, im, `major ${pm} != index ${im}`); assert.ok(in_ - pn <= 1, `pin ${pin} lags the index ${index} by more than one minor`);
});

test("apps/dental-api pins @kiorex/pay-contract ^1.3.0 (kiorly-pay-compat)", () => {
  const tool = join(dirname(createRequire(join(ROOT, "apps/dental-api/package.json")).resolve("@kiorex/pay-contract/package.json")), "scripts", "compat-check.mjs");
  assert.match(execFileSync(process.execPath, [tool, "--package", join(ROOT, "apps/dental-api/package.json"), "--require", "^1.3.0"], { encoding: "utf8" }), /^OK .*@kiorex\/pay-contract 1\.\d+\.\d+/m);
});
