// PASSPORT_SCALE_01 section 08 for Kiorly Dental: the branded public page. Same contract as the Clinic portal (mshall/kiorly-clinic#299, `portal-profile.core.ts`):
// DRAFT by default, slug rules, brand validation, an explicit public allow-list, noindex unless PUBLISHED, one 404 for everything that is not published.
// Pure: no database, no clock, no network. The only identity is the practice (organisation) id; no second identity or patient data is involved.
import { createHash } from "node:crypto";
import { qrSvg } from "./qr.ts";

export const PORTAL_FLAG = "dental.passport_portal";
export const RESERVED_SLUGS = new Set(["admin", "api", "app", "www", "passport", "kiorly", "kiorly", "login", "portal", "static", "assets", "health", "status", "help", "support", "billing", "pay", "marketplace"]);
const SLUG_RE = /^[a-z0-9](?:[a-z0-9-]{1,38}[a-z0-9])$/;
export const DEFAULT_COLOR = "#4338CA";

export type SlugVerdict = { ok: true } | { ok: false; reason: "FORMAT" | "RESERVED" | "DOUBLE_HYPHEN" };
export function validateSlug(slug: string): SlugVerdict {
  if (!SLUG_RE.test(slug)) return { ok: false, reason: "FORMAT" };
  if (slug.includes("--")) return { ok: false, reason: "DOUBLE_HYPHEN" };
  if (RESERVED_SLUGS.has(slug)) return { ok: false, reason: "RESERVED" };
  return { ok: true };
}
export const isHexColor = (v: string): boolean => /^#[0-9a-fA-F]{6}$/.test(v);

/** Contrast of white text on the brand colour; below 4.5 the page falls back to the Kiorly default. */
export function contrastWithWhite(hex: string): number {
  const c = [1, 3, 5].map((i) => parseInt(hex.slice(i, i + 2), 16) / 255).map((v) => (v <= 0.03928 ? v / 12.92 : ((v + 0.055) / 1.055) ** 2.4));
  const L = 0.2126 * c[0]! + 0.7152 * c[1]! + 0.0722 * c[2]!;
  return 1.05 / (L + 0.05);
}
/** A logo is an uploaded asset path of this site (never a protocol-relative or external URL: the page CSP allows images from this origin only). */
export const isLogoPath = (p: string): boolean => /^\/(?!\/)[A-Za-z0-9/_.-]{1,298}$/.test(p) && !p.includes("..");
export const isWidgetOrigin = (o: string): boolean => /^https:\/\/[a-z0-9]([a-z0-9.-]*[a-z0-9])?(:\d{1,5})?$/.test(o);
export const widgetOriginAllowed = (origin: string | undefined, allowed: readonly string[]): boolean => !!origin && allowed.includes(origin);

export interface PortalService { name: string; priceMinor: number | null; currency: string }
export function validateServices(v: unknown): { ok: true; value: PortalService[] } | { ok: false } {
  if (v === undefined) return { ok: true, value: [] };
  if (!Array.isArray(v) || v.length > 60) return { ok: false };
  const out: PortalService[] = [];
  for (const s of v) {
    if (!s || typeof s !== "object") return { ok: false };
    const { name, priceMinor, currency } = s as Record<string, unknown>;
    if (typeof name !== "string" || !name.trim() || name.length > 120) return { ok: false };
    if (!(priceMinor === null || priceMinor === undefined || (typeof priceMinor === "number" && Number.isInteger(priceMinor) && priceMinor >= 0 && priceMinor <= 100_000_000))) return { ok: false };
    if (typeof currency !== "string" || !/^[A-Z]{3}$/.test(currency)) return { ok: false };
    out.push({ name: name.trim(), priceMinor: (priceMinor ?? null) as number | null, currency });
  }
  return { ok: true, value: out };
}

/** Return URLs must be https on a host the practice registered (or relative). Everything else becomes the portal root. */
export function safeReturnUrl(candidate: string | undefined, allowedHosts: readonly string[], fallback = "/"): string {
  if (!candidate) return fallback;
  if (candidate.startsWith("/") && !candidate.startsWith("//") && !candidate.includes("\\")) return candidate;
  try { const u = new URL(candidate); return u.protocol === "https:" && allowedHosts.includes(u.hostname) ? u.toString() : fallback; } catch { return fallback; }
}

/** Public QR payload: the opaque slug and a source label only; never a person, an appointment, a branch name or a clinical term. */
export const QR_SOURCES = ["qr", "branch", "practitioner", "poster", "invoice", "prescription"] as const;
export type QrSource = (typeof QR_SOURCES)[number];
export function publicQrUrl(base: string, slug: string, source: QrSource = "qr"): string {
  const u = new URL(`/p/${slug}`, base); u.searchParams.set("s", source); return u.toString();
}

export type PortalStatus = "DRAFT" | "PUBLISHED" | "UNPUBLISHED";
export interface PortalRow {
  slug: string; status: PortalStatus; displayName: string; primaryColor: string; logoAssetPath: string | null; poweredBy: boolean; services: PortalService[];
  hours: string | null; directions: string | null; publicContact: string | null;
}
export interface PublicPortal {
  slug: string; displayName: string; brand: { primaryColor: string; logo: string | null; poweredByKiorly: boolean };
  services: { name: string; price: { minor: number; currency: string } | null }[]; hours: string | null; directions: string | null; contact: string | null;
}
/** Explicit allow-list. A draft or unpublished portal has no projection (null): nothing about it can leave the API. */
export function publicProjection(p: PortalRow): PublicPortal | null {
  if (p.status !== "PUBLISHED") return null;
  return {
    slug: p.slug, displayName: p.displayName,
    brand: { primaryColor: isHexColor(p.primaryColor) && contrastWithWhite(p.primaryColor) >= 4.5 ? p.primaryColor : DEFAULT_COLOR, logo: p.logoAssetPath && isLogoPath(p.logoAssetPath) ? p.logoAssetPath : null, poweredByKiorly: p.poweredBy },
    services: p.services.map((s) => ({ name: s.name, price: s.priceMinor == null ? null : { minor: s.priceMinor, currency: s.currency } })),
    hours: p.hours, directions: p.directions, contact: p.publicContact,
  };
}
export const robotsFor = (status: PortalStatus | null): "index,follow" | "noindex,nofollow" => (status === "PUBLISHED" ? "index,follow" : "noindex,nofollow");

// ---- locales ---------------------------------------------------------------------------------------------------------------------------------------
/** fr and es are MACHINE_DRAFT (no native-speaker review yet), as in the Clinic portal. */
export type PortalLocale = "ar" | "en" | "fr" | "es";
export const PORTAL_LOCALES: readonly PortalLocale[] = ["ar", "en", "fr", "es"];
export interface PortalStrings { notFound: string; services: string; hours: string; directions: string; contact: string; priceOnRequest: string; poweredBy: string; print: string; qrTitle: string; language: string; call: string; skip: string; kind: string }
export const PORTAL_STRINGS: Record<PortalLocale, PortalStrings> = {
  ar: { notFound: "هذه الصفحة غير متاحة.", services: "الخدمات", hours: "مواعيد العمل", directions: "الوصول إلينا", contact: "للتواصل", priceOnRequest: "السعر عند الطلب", poweredBy: "بدعم من Kiorly", print: "طباعة رمز QR", qrTitle: "امسح الرمز لفتح هذه الصفحة", language: "اللغة", call: "اتصل", skip: "تخطَّ إلى المحتوى", kind: "عيادة أسنان" },
  en: { notFound: "This page is not available.", services: "Services", hours: "Opening hours", directions: "Getting here", contact: "Contact", priceOnRequest: "Price on request", poweredBy: "Powered by Kiorly", print: "Print QR code", qrTitle: "Scan to open this page", language: "Language", call: "Call", skip: "Skip to content", kind: "Dental practice" },
  fr: { notFound: "Cette page n'est pas disponible.", services: "Services", hours: "Horaires d'ouverture", directions: "Comment venir", contact: "Contact", priceOnRequest: "Prix sur demande", poweredBy: "Propulsé par Kiorly", print: "Imprimer le code QR", qrTitle: "Scannez pour ouvrir cette page", language: "Langue", call: "Appeler", skip: "Aller au contenu", kind: "Cabinet dentaire" },
  es: { notFound: "Esta página no está disponible.", services: "Servicios", hours: "Horario", directions: "Cómo llegar", contact: "Contacto", priceOnRequest: "Precio a consultar", poweredBy: "Con tecnología de Kiorly", print: "Imprimir código QR", qrTitle: "Escanee para abrir esta página", language: "Idioma", call: "Llamar", skip: "Saltar al contenido", kind: "Clínica dental" },
};
export const LOCALE_LABEL: Record<PortalLocale, string> = { ar: "العربية", en: "English", fr: "Français", es: "Español" };
export const isRtl = (l: PortalLocale): boolean => l === "ar";
export const asPortalLocale = (v: string | null | undefined): PortalLocale | null => { const s = String(v ?? "").slice(0, 2).toLowerCase(); return (PORTAL_LOCALES as readonly string[]).includes(s) ? (s as PortalLocale) : null; };
/** ?l= wins; otherwise the first supported language of Accept-Language; otherwise English. Never stored, never in a cookie. */
export function pickLocale(query: string | null, acceptLanguage: string | undefined): PortalLocale {
  const q = asPortalLocale(query); if (q && /^[A-Za-z]{2}$/.test(query ?? "")) return q;
  for (const part of String(acceptLanguage ?? "").split(",")) { const l = asPortalLocale(part.trim().split(";")[0]); if (l) return l; }
  return "en";
}
/** Only a plain phone number becomes a tel: link; anything else stays text. */
export const telHref = (contact: string | null | undefined): string | null => { const c = (contact ?? "").trim(); return /^\+?[0-9 ()-]{7,20}$/.test(c) ? `tel:${c.replace(/[^0-9+]/g, "")}` : null; };
export function formatPrice(minor: number, currency: string, locale: PortalLocale): string {
  try { return new Intl.NumberFormat(locale === "ar" ? "ar-EG" : locale, { style: "currency", currency }).format(minor / 100); } catch { return `${(minor / 100).toFixed(2)} ${currency}`; }
}

// ---- HTML ------------------------------------------------------------------------------------------------------------------------------------------
const esc = (s: string): string => s.replace(/[&<>"'`]/g, (c) => `&#${c.charCodeAt(0)};`);
const sha256b64 = (s: string): string => createHash("sha256").update(s).digest("base64");

/** CSP for the public page: this origin only. The brand colour is one inline style block pinned by its hash (no 'unsafe-inline', no nonce, so the page stays cacheable). */
export function portalCsp(styleBlock: string | null): string {
  return `default-src 'none'; script-src 'self'; style-src 'self'${styleBlock ? ` 'sha256-${sha256b64(styleBlock)}'` : ""}; img-src 'self' data:; font-src 'self'; connect-src 'none'; base-uri 'none'; form-action 'none'; frame-ancestors 'none'`;
}
export const PORTAL_HEADERS = { "x-content-type-options": "nosniff", "referrer-policy": "no-referrer", "permissions-policy": "camera=(), microphone=(), geolocation=()" } as const;

export interface Rendered { status: number; headers: Record<string, string>; body: string }

function shell(locale: PortalLocale, title: string, robots: string, styleBlock: string | null, body: string): string {
  const s = PORTAL_STRINGS[locale];
  const langs = PORTAL_LOCALES.map((l) => `<a href="?l=${l}" hreflang="${l}" lang="${l}"${l === locale ? ' aria-current="true"' : ""} class="pp-lang">${esc(LOCALE_LABEL[l])}</a>`).join("");
  return `<!doctype html>
<html lang="${locale}" dir="${isRtl(locale) ? "rtl" : "ltr"}">
<head>
<meta charset="utf-8">
<meta name="viewport" content="width=device-width, initial-scale=1">
<meta name="robots" content="${robots}">
<title>${esc(title)}</title>
<link rel="stylesheet" href="/app/portal.css">
${styleBlock ?? ""}
</head>
<body>
<a href="#portal-main" class="pp-skip">${esc(s.skip)}</a>
<nav class="pp-langs" aria-label="${esc(s.language)}">${langs}</nav>
<main id="portal-main" class="pp-main">
${body}
</main>
<script src="/app/js/portal-print.js" defer></script>
</body>
</html>
`;
}

/** The one answer for an unknown slug, a draft, an unpublished portal, a flag that is OFF and a practice that is not active: the same bytes for all of them. */
export function renderNotFound(locale: PortalLocale): Rendered {
  const body = shell(locale, PORTAL_STRINGS[locale].notFound, "noindex,nofollow", null, `<p role="status" class="pp-missing">${esc(PORTAL_STRINGS[locale].notFound)}</p>`);
  return { status: 404, headers: { "content-type": "text/html; charset=utf-8", "cache-control": "no-store", "x-robots-tag": "noindex, nofollow", "content-security-policy": portalCsp(null), ...PORTAL_HEADERS }, body };
}

export function renderPortal(p: PublicPortal, locale: PortalLocale, publicBase: string): Rendered {
  const s = PORTAL_STRINGS[locale]; const color = isHexColor(p.brand.primaryColor) ? p.brand.primaryColor : DEFAULT_COLOR;
  const styleBlock = `<style>:root{--pp-brand:${color}}</style>`; // the colour is a validated 6-digit hex
  const tel = telHref(p.contact);
  const qr = qrSvg(publicQrUrl(publicBase, p.slug, "qr"), s.qrTitle);
  const services = p.services.length ? `<section aria-labelledby="pp-services"><h2 id="pp-services">${esc(s.services)}</h2><ul class="pp-services">${p.services.map((x) => `<li><span>${esc(x.name)}</span><span class="pp-price">${esc(x.price ? formatPrice(x.price.minor, x.price.currency, locale) : s.priceOnRequest)}</span></li>`).join("")}</ul></section>` : "";
  const block = (id: string, h: string, text: string | null) => (text ? `<section aria-labelledby="${id}"><h2 id="${id}">${esc(h)}</h2><p class="pp-pre">${esc(text)}</p></section>` : "");
  const contact = p.contact ? `<section aria-labelledby="pp-contact"><h2 id="pp-contact">${esc(s.contact)}</h2>${tel ? `<a class="pp-call" href="${esc(tel)}">${esc(s.call)}: <bdi>${esc(p.contact)}</bdi></a>` : `<p>${esc(p.contact)}</p>`}</section>` : "";
  const logo = p.brand.logo ? `<img class="pp-logo" src="${esc(p.brand.logo)}" alt="" width="56" height="56" referrerpolicy="no-referrer">` : "";
  const body = `<article class="pp-card">
<header class="pp-head">${logo}<div><h1>${esc(p.displayName)}</h1><p class="pp-kind">${esc(s.kind)}</p></div></header>
${services}${block("pp-hours", s.hours, p.hours)}${block("pp-dir", s.directions, p.directions)}${contact}
${qr ? `<section class="pp-qr" aria-label="${esc(s.qrTitle)}">${qr}<p>${esc(s.qrTitle)}</p><button type="button" class="pp-print" id="pp-print">${esc(s.print)}</button></section>` : ""}
${p.brand.poweredByKiorly ? `<footer class="pp-foot">${esc(s.poweredBy)}</footer>` : ""}
</article>`;
  return { status: 200, headers: { "content-type": "text/html; charset=utf-8", "cache-control": "no-store", "x-robots-tag": "index, follow", "content-security-policy": portalCsp(styleBlock), ...PORTAL_HEADERS }, body: shell(locale, p.displayName, "index,follow", styleBlock, body) };
}

/** Where the QR points: the configured public URL, else the request's own host when it is a plain hostname (never a value that could carry markup or a path). */
export function publicBaseFor(configured: string | undefined, host: string | undefined, proto: string | undefined): string {
  if (configured) return configured.replace(/\/$/, "");
  const h = String(host ?? ""); const okHost = /^[a-z0-9]([a-z0-9.-]*[a-z0-9])?(:\d{1,5})?$/i.test(h) ? h : "localhost";
  return `${proto === "http" ? "http" : "https"}://${okHost}`;
}
