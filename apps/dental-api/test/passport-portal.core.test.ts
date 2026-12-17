// Branded public page rules (PASSPORT_SCALE_01 section 08), pure: slug, brand, projection, locales, HTML escaping, CSP, QR. Same contract as the Clinic portal (mshall/kiorly-clinic#299).
import test from "node:test";
import assert from "node:assert/strict";
import { PORTAL_LOCALES, PORTAL_STRINGS, asPortalLocale, contrastWithWhite, isLogoPath, isRtl, isWidgetOrigin, pickLocale, portalCsp, publicBaseFor, publicProjection, publicQrUrl, renderNotFound, renderPortal, robotsFor, safeReturnUrl, telHref, validateServices, validateSlug, widgetOriginAllowed } from "../src/passport-portal.core.ts";
import type { PortalRow } from "../src/passport-portal.core.ts";
import { qrMatrix, qrSvg } from "../src/qr.ts";

const row = (o: Partial<PortalRow> = {}): PortalRow => ({ slug: "smile-test", status: "PUBLISHED", displayName: "Smile Test Dental", primaryColor: "#0F4C81", logoAssetPath: null, poweredBy: true, services: [{ name: "Check-up", priceMinor: 25000, currency: "EGP" }, { name: "Whitening", priceMinor: null, currency: "EGP" }], hours: "Sat-Thu 10:00-18:00", directions: "Second floor", publicContact: "+20 100 123 4567", ...o });

test("slug: format, reserved words, double hyphen, length", () => {
  assert.deepEqual(validateSlug("smile-test"), { ok: true });
  for (const [s, r] of [["ab", "FORMAT"], ["-abc", "FORMAT"], ["abc-", "FORMAT"], ["ABC", "FORMAT"], ["a b", "FORMAT"], ["a".repeat(41), "FORMAT"], ["a--b", "DOUBLE_HYPHEN"], ["admin", "RESERVED"], ["kiorly", "RESERVED"], ["api", "RESERVED"]] as const) assert.deepEqual(validateSlug(s), { ok: false, reason: r }, s);
});
test("brand: colour, contrast fallback, logo path, widget origins, return URL", () => {
  assert.ok(contrastWithWhite("#0F4C81") >= 4.5); assert.ok(contrastWithWhite("#FFFF00") < 4.5);
  assert.equal(publicProjection(row({ primaryColor: "#FFFF00" }))!.brand.primaryColor, "#4338CA");
  assert.equal(publicProjection(row({ primaryColor: "red;background:url(x)" }))!.brand.primaryColor, "#4338CA");
  assert.equal(isLogoPath("/assets/logo.png"), true); for (const p of ["//evil.test/x.png", "https://x.test/a.png", "javascript:x", "/a/../b", "/a b"]) assert.equal(isLogoPath(p), false, p);
  assert.equal(isWidgetOrigin("https://clinic.example"), true); for (const o of ["http://clinic.example", "https://clinic.example/path", "*", "https://", "javascript:1"]) assert.equal(isWidgetOrigin(o), false, o);
  assert.equal(widgetOriginAllowed("https://clinic.example", ["https://clinic.example"]), true); assert.equal(widgetOriginAllowed("https://evil.example", ["https://clinic.example"]), false); assert.equal(widgetOriginAllowed(undefined, ["x"]), false);
  assert.equal(safeReturnUrl("/visit", []), "/visit"); assert.equal(safeReturnUrl("//evil.test", []), "/"); assert.equal(safeReturnUrl("https://ok.test/x", ["ok.test"]), "https://ok.test/x"); assert.equal(safeReturnUrl("https://evil.test/x", ["ok.test"]), "/"); assert.equal(safeReturnUrl("http://ok.test", ["ok.test"]), "/");
});
test("services: names, whole-number minor prices, currency, count", () => {
  assert.equal(validateServices([{ name: "X", priceMinor: 1, currency: "EGP" }]).ok, true); assert.equal(validateServices(undefined).ok, true);
  for (const bad of [[{ name: "", priceMinor: 1, currency: "EGP" }], [{ name: "X", priceMinor: 1.5, currency: "EGP" }], [{ name: "X", priceMinor: -1, currency: "EGP" }], [{ name: "X", priceMinor: 1, currency: "egp" }], "x", Array.from({ length: 61 }, () => ({ name: "X", priceMinor: 1, currency: "EGP" }))]) assert.equal(validateServices(bad).ok, false);
});
test("projection is an allow-list; draft and unpublished have none; robots follow the status", () => {
  const p = publicProjection({ ...row(), internalNotes: "secret", patientCount: 12 } as PortalRow & Record<string, unknown>)!;
  assert.deepEqual(Object.keys(p).sort(), ["brand", "contact", "directions", "displayName", "hours", "services", "slug"]);
  assert.deepEqual(Object.keys(p.brand).sort(), ["logo", "poweredByKiorly", "primaryColor"]); assert.equal(JSON.stringify(p).includes("secret"), false);
  assert.equal(publicProjection(row({ status: "DRAFT" })), null); assert.equal(publicProjection(row({ status: "UNPUBLISHED" })), null);
  assert.equal(robotsFor("PUBLISHED"), "index,follow"); for (const s of ["DRAFT", "UNPUBLISHED", null] as const) assert.equal(robotsFor(s), "noindex,nofollow");
});
test("QR payload carries the slug and a source label only", () => {
  assert.equal(publicQrUrl("https://dental.example", "smile-test", "poster"), "https://dental.example/p/smile-test?s=poster");
  assert.equal(new URL(publicQrUrl("https://dental.example/", "smile-test")).searchParams.size, 1);
});
test("locales: four, every key present, Arabic is RTL, fallback and selection", () => {
  const keys = Object.keys(PORTAL_STRINGS.en).sort();
  for (const l of PORTAL_LOCALES) { assert.deepEqual(Object.keys(PORTAL_STRINGS[l]).sort(), keys, l); for (const k of keys) assert.ok((PORTAL_STRINGS[l] as unknown as Record<string, string>)[k]!.trim().length > 0, `${l}.${k}`); }
  assert.notEqual(PORTAL_STRINGS.ar.services, PORTAL_STRINGS.en.services); assert.notEqual(PORTAL_STRINGS.fr.skip, PORTAL_STRINGS.en.skip); assert.notEqual(PORTAL_STRINGS.es.skip, PORTAL_STRINGS.en.skip);
  assert.equal(isRtl("ar"), true); assert.equal(isRtl("fr"), false); assert.equal(asPortalLocale("ar-EG"), "ar"); assert.equal(asPortalLocale("de"), null);
  assert.equal(pickLocale("fr", "ar"), "fr"); assert.equal(pickLocale(null, "es-ES,es;q=0.9"), "es"); assert.equal(pickLocale("zz", undefined), "en"); assert.equal(pickLocale("<script>", "ar"), "ar"); assert.equal(pickLocale(null, "de,fr;q=0.5"), "fr");
});
test("tel link only for a plain phone number", () => {
  assert.equal(telHref("+20 100 123 4567"), "tel:+201001234567"); for (const c of ["javascript:alert(1)", "a@b.com", "call 123", null]) assert.equal(telHref(c as string | null), null);
});
test("HTML: escaped, localised, RTL, a11y landmarks, strict CSP, no inline script, brand colour only as a pinned style block", () => {
  const pp = publicProjection(row({ displayName: `<img src=x onerror=alert(1)>Dr "A"`, directions: `</p><script>alert(1)</script>`, services: [{ name: `<b>x</b>`, priceMinor: 100, currency: "EGP" }], logoAssetPath: "/assets/l.png" }))!;
  const out = renderPortal(pp, "ar", "https://dental.example");
  assert.equal(out.status, 200); assert.ok(out.body.includes('<html lang="ar" dir="rtl">')); assert.equal(out.body.includes("<script>alert"), false); assert.equal(out.body.includes("<img src=x"), false); assert.equal(out.body.includes("<b>x</b>"), false);
  assert.ok(out.body.includes('<main id="portal-main"')); assert.ok(out.body.includes('class="pp-skip"')); assert.ok(out.body.includes('<h1>')); assert.ok(out.body.includes('aria-labelledby="pp-services"')); assert.ok(out.body.includes('name="robots" content="index,follow"'));
  assert.equal((out.body.match(/<script/g) ?? []).length, 1); assert.ok(out.body.includes('<script src="/app/js/portal-print.js" defer>')); assert.equal(/<[^>]*\s(style|on[a-z]+)=/i.test(out.body), false); // no inline style attribute or event handler in any real tag
  const csp = out.headers["content-security-policy"]!; assert.ok(csp.includes("default-src 'none'") && csp.includes("script-src 'self'") && csp.includes("frame-ancestors 'none'") && !csp.includes("unsafe-inline"));
  const block = out.body.match(/<style>[^<]*<\/style>/)![0]; assert.equal(csp, portalCsp(block)); assert.ok(block.includes("#0F4C81"));
  assert.ok(out.body.includes("<svg")); assert.equal(out.headers["x-robots-tag"], "index, follow");
  for (const l of PORTAL_LOCALES) { const o = renderPortal(pp, l, "https://dental.example"); assert.ok(o.body.includes(`<html lang="${l}" dir="${isRtl(l) ? "rtl" : "ltr"}">`)); assert.ok(o.body.includes(PORTAL_STRINGS[l].services)); }
  assert.ok(renderPortal(publicProjection(row({ poweredBy: false }))!, "en", "https://d.example").body.includes("Powered by Kiorly") === false);
});
test("not-found page: noindex, identical regardless of cause, no slug in it", () => {
  const a = renderNotFound("en"), b = renderNotFound("en"); assert.equal(a.status, 404); assert.equal(a.body, b.body); assert.equal(a.headers["x-robots-tag"], "noindex, nofollow"); assert.ok(a.body.includes('content="noindex,nofollow"'));
});
test("public base URL: configured wins; a host with markup or a path falls back", () => {
  assert.equal(publicBaseFor("https://dental.example/", "x", undefined), "https://dental.example"); assert.equal(publicBaseFor(undefined, "dental.test.kiorly.com", "https"), "https://dental.test.kiorly.com");
  assert.equal(publicBaseFor(undefined, `evil.test/"><script>`, "https"), "https://localhost");
});
test("QR encoder: structure, capacity limits, SVG", () => {
  const m = qrMatrix("https://dental.example/p/smile-test?s=qr")!; assert.ok(m.length === 29 || m.length === 33 || m.length === 37, String(m.length)); assert.equal(m.length % 4, 1);
  for (const [x, y] of [[0, 0], [m.length - 7, 0], [0, m.length - 7]] as const) { assert.equal(m[y]![x], true); assert.equal(m[y + 3]![x + 3], true); assert.equal(m[y + 1]![x + 1], false); }
  assert.equal(m[m.length - 8]![8], true); // dark module
  assert.ok(qrMatrix("x".repeat(211)) !== null); assert.equal(qrMatrix("x".repeat(300)), null);
  const svg = qrSvg("https://dental.example/p/a", `QR "x"`)!; assert.ok(svg.startsWith("<svg") && svg.includes('role="img"') && !svg.includes('"x"'));
  assert.equal(JSON.stringify(qrMatrix("same")), JSON.stringify(qrMatrix("same")));
});
