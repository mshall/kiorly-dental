// Kiorly brand (founder, 4 Dec 2026: "kiorly dental logo is messed up ... revise it"): Dental uses only the official Kiorly logos (Unified Brand Identity V1.0, product dental) and the Dental lockups that ship
// in @kiorly/vertical-framework web/brand (generated from _brand, checksummed). No logo or icon file of its own, no inline mark, favicons from brand/dental/.
import { test } from "node:test";
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { fileURLToPath } from "node:url";
import { checkBrand } from "@kiorly/vertical-framework";

const webDir = fileURLToPath(new URL("../apps/dental-web/public", import.meta.url));
const brandDir = fileURLToPath(new URL("./web/brand", import.meta.resolve("@kiorly/vertical-framework/package.json")));

test("checkBrand: official brand files unchanged, no home-made logo, Dental lockup in sign-in and header, favicon from brand/dental", () => {
  assert.deepEqual(checkBrand({ webDir, brandDir, product: "dental" }), []);
});

test("the sign-in screen and the app header use the lockup for every theme and language, and the page names the product", () => {
  const html = readFileSync(`${webDir}/index.html`, "utf8"); const js = readFileSync(`${webDir}/js/main.js`, "utf8");
  assert.match(html, /<body data-product="dental">/);
  for (const v of ["kiorly-dental-logo.svg", "kiorly-dental-logo-dark.svg"]) { assert.ok(html.includes(`brand/${v}`), `header ${v}`); assert.ok(js.includes(`"${v}"`), `sign-in card ${v}`); }
  assert.match(html, /<html[^>]*data-kiorly-product="dental"/); assert.doesNotMatch(html, /362fa2/i); // brand-allow: legacy-record
  assert.match(html, /class="kui-pane"/); assert.doesNotMatch(html + js, /class="mark"|\.mark"|brand-text/);
});
