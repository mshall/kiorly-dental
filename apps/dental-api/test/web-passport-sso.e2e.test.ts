// Kiorly Home opens Dental at /app/?sso=passport&from=kiorly-home: the page starts the Passport sign-in by itself (PKCE, client kiorly-dental-web, scope
// with kx_org from the vendored KVF passport-pkce.js); without the hint it waits for the button. Real browser; a fake Passport answers discovery only.
import test, { after, before } from "node:test";
import assert from "node:assert/strict";
import { createRequire } from "node:module";
import { createServer, type Server } from "node:http";
import type { AddressInfo } from "node:net";
import { createWorld, type World } from "./helpers.ts";
import { staffSignIn } from "../src/staff-signin.ts";

const here = new URL(".", import.meta.url).pathname; const req = createRequire(here);
let pw: any = null; for (const p of ["playwright", `${here}../../../node_modules/playwright`, `${here}../../../../node_modules/playwright`, `${here}../../../../../node_modules/playwright`]) { try { pw = req(p); break; } catch { /* next */ } }
let w: World | undefined; let pp: Server | undefined; let ISS = ""; let browser: any; let ok = false;

before(async () => {
  if (!pw) { if (process.env.KX_REQUIRE_BROWSER) throw new Error("browser tooling missing (KX_REQUIRE_BROWSER=1)"); return; }
  try { browser = await pw.chromium.launch(); } catch { if (process.env.KX_REQUIRE_BROWSER) throw new Error("no browser (KX_REQUIRE_BROWSER=1)"); return; }
  pp = createServer((rq, rs) => { rs.setHeader("content-type", "application/json"); if (rq.url === "/.well-known/openid-configuration") return void rs.end(JSON.stringify({ authorization_endpoint: `${ISS}/auth`, token_endpoint: `${ISS}/token`, jwks_uri: `${ISS}/jwks` })); rs.statusCode = 404; rs.end("{}"); });
  await new Promise<void>((r) => pp!.listen(0, "127.0.0.1", r)); ISS = `http://127.0.0.1:${(pp!.address() as AddressInfo).port}`;
  w = await createWorld({}, (db, tokens) => ({ devLogin: false, staff: staffSignIn(db, tokens, { KD_PASSPORT_ISSUER: ISS } as NodeJS.ProcessEnv) }));
  ok = true;
});
after(async () => { await browser?.close(); pp?.close(); await w?.close(); });

test("arriving from Kiorly Home with ?sso=passport goes straight to Passport with PKCE, the Dental client and the kx_org scope; without it the page waits", async (ctx) => {
  if (!ok) return ctx.skip("browser tooling not available");
  const base = w!.base; const page = await browser.newPage();
  let authUrl: URL | null = null;
  await page.route(`${ISS}/auth**`, (r: any) => { authUrl = new URL(r.request().url()); return r.fulfill({ status: 200, contentType: "text/html", body: "<title>passport</title>" }); });
  await page.goto(`${base}/app/?sso=passport&from=kiorly-home`);
  await page.waitForURL((u: URL) => u.toString().startsWith(`${ISS}/auth`), { timeout: 15_000 });
  const q = authUrl!.searchParams;
  assert.equal(q.get("client_id"), "kiorly-dental-web"); assert.equal(q.get("response_type"), "code"); assert.equal(q.get("code_challenge_method"), "S256");
  assert.match(q.get("scope")!, /\bkx_org\b/); assert.equal(q.get("redirect_uri"), `${base}/app/`, "the hint is dropped from the redirect URI registered at Passport");
  const p2 = await browser.newPage(); await p2.goto(`${base}/app/`); await p2.waitForLoadState("networkidle");
  assert.ok(p2.url().startsWith(base), "no hint: stays on the sign-in page");
  assert.equal(await p2.isEnabled('button[aria-describedby="passport-note"]'), true);
  await page.close(); await p2.close();
});
