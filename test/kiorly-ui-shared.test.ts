// Kiorly staff web design system: kiorly-ui.css, theme.js, passport-pkce.js and the brand fonts are NOT copied into this repository. They ship in the
// versioned @kiorly/vertical-framework package (web/) and are served from it (apps/dental-api/src/http.ts, apps/dental-web/Dockerfile). Light theme by
// default; dark is a neutral grey chosen by the person, never the operating system's setting.
import { test } from "node:test";
import assert from "node:assert/strict";
import { existsSync, readFileSync } from "node:fs";
import { fileURLToPath } from "node:url";

const den = (f: string) => new URL(`../apps/dental-web/public/${f}`, import.meta.url);
const kvf = (f: string) => fileURLToPath(new URL(`./web/${f}`, import.meta.resolve("@kiorly/vertical-framework/package.json")));
const SHARED = ["kiorly-ui.css", "kiorly-tokens.css", "kiorly-brand.css", "theme.js", "passport-pkce.js", "fonts", "brand"];

test("the shared files are not copied here; the pinned package carries them", () => {
  for (const f of SHARED) { assert.ok(!existsSync(den(f)), `apps/dental-web/public/${f} must come from @kiorly/vertical-framework, not a copy`); assert.ok(existsSync(kvf(f)), `package web/${f}`); }
  // KVF 1.12.0: Kiorly surfaces use Jost (brand/fonts) and IBM Plex Sans Arabic; Plus Jakarta Sans is the Kiorly face and is no longer shipped here
  for (const f of ["ibm-plex-sans-arabic-400", "ibm-plex-sans-arabic-600"]) assert.ok(existsSync(kvf(`fonts/${f}.woff2`)), f);
  for (const f of ["Jost_400Regular", "Jost_500Medium", "Jost_600SemiBold"]) assert.ok(existsSync(kvf(`brand/fonts/${f}.ttf`)), f);
  assert.ok(existsSync(kvf("fonts/OFL.txt")));
});

test("the static handler and the web image take the shared files from the package", () => {
  assert.match(readFileSync(new URL("../apps/dental-api/src/http.ts", import.meta.url), "utf8"), /import\.meta\.resolve\("@kiorly\/vertical-framework\/package\.json"\)/);
  assert.match(readFileSync(new URL("../apps/dental-web/Dockerfile", import.meta.url), "utf8"), /node_modules\/@kiorly\/vertical-framework\/web/);
});

test("light theme by default: the page starts light, loads theme.js before the stylesheet, and nothing follows the operating system", () => {
  const html = readFileSync(den("index.html"), "utf8");
  assert.match(html, /<html[^>]*data-theme="light"/); assert.match(html, /<script src="theme\.js"><\/script>[\s\S]*<link rel="stylesheet" href="kiorly-ui\.css">/);
  const js = readFileSync(kvf("theme.js"), "utf8"); assert.match(js, /t === "dark" \? "dark" : "light"/); assert.doesNotMatch(js, /prefers-color-scheme/);
  assert.doesNotMatch(readFileSync(den("app.css"), "utf8") + readFileSync(kvf("kiorly-ui.css"), "utf8"), /prefers-color-scheme/);
});

test("Passport sign-in in the browser: PKCE S256 with state and nonce; the code is only handed to the product API", () => {
  const js = readFileSync(kvf("passport-pkce.js"), "utf8");
  assert.match(js, /code_challenge_method: "S256"/); assert.match(js, /saved\.state !== p\.get\("state"\)/); assert.match(js, /nonce: nonce/);
  assert.doesNotMatch(js, /token_endpoint|client_secret|localStorage/);
  assert.match(readFileSync(den("index.html"), "utf8"), /<script src="passport-pkce\.js"><\/script>/);
});
