// PASSPORT_SCALE_01 section 08 for Kiorly Dental: staff manage the practice's branded page, anyone may read it once it is PUBLISHED.
// Staff side: permission dental.admin, writes behind dental.passport_portal (launch-locked, OFF) and, like every Dental write, behind the practice's activation (GDN1,
// unchanged). Public side: one lookup by slug; unknown, DRAFT, UNPUBLISHED, flag OFF and not-yet-activated practices all return null (the caller sends one 404).
import { DomainError } from "@kiorly/vertical-framework";
import { activationOf, effectiveFlags } from "./core.ts";
import type { Ctx, Deps, Op, Rec } from "./core.ts";
import { audit } from "./db.ts";
import { DEFAULT_COLOR, PORTAL_FLAG, isHexColor, isLogoPath, isWidgetOrigin, publicProjection, publicQrUrl, QR_SOURCES, validateServices, validateSlug } from "./passport-portal.core.ts";
import type { PortalRow, PortalService, PortalStatus, PublicPortal, QrSource } from "./passport-portal.core.ts";
import { qrSvg } from "./qr.ts";

const optText = (v: unknown, max: number, what: string): string | null => {
  if (v === undefined || v === null || v === "") return null;
  if (typeof v !== "string" || v.length > max) throw new DomainError("BAD_REQUEST", `${what} must be text of at most ${max} characters`);
  return v;
};
const hostList = (v: unknown, what: string): string[] => {
  if (v === undefined) return [];
  if (!Array.isArray(v) || v.length > 20 || v.some((h) => typeof h !== "string" || !/^[a-z0-9]([a-z0-9.-]*[a-z0-9])?$/.test(h))) throw new DomainError("BAD_REQUEST", `${what} must be a list of host names`);
  return v as string[];
};
const staffView = (r: Rec) => ({
  slug: r.slug as string, status: r.status as PortalStatus, displayName: r.display_name as string, primaryColor: r.primary_color as string, logoAssetPath: (r.logo_asset_path ?? null) as string | null,
  poweredBy: r.powered_by as boolean, services: r.services as PortalService[], hours: r.hours ?? null, directions: r.directions ?? null, publicContact: r.public_contact ?? null,
  allowedWidgetOrigins: r.allowed_widget_origins as string[], returnHosts: r.return_hosts as string[], publishedAt: r.published_at ? new Date(r.published_at).toISOString() : null,
});

export function passportPortalApi(d: Deps, op: Op) {
  const gate = (x: Ctx) => { if (!x.flags.has(PORTAL_FLAG)) throw new DomainError("FEATURE_DISABLED", `${PORTAL_FLAG} is off for this practice`); };

  const get = op({ name: "passport-portal-get", perm: ["dental.admin"] }, async (x) => {
    gate(x);
    const r = (await x.c.query("select * from passport_portal_profiles where org_id=$1", [x.orgId])).rows[0];
    return { portal: r ? staffView(r) : null };
  });

  /** Create or update the page. The first call makes an unpublished DRAFT; an edit never changes the status. */
  const upsertOp = op({ name: "passport-portal-save", perm: ["dental.admin"], write: true, flag: PORTAL_FLAG, entity: "passport-portal" }, async (x, i: Rec) => {
    const slug = String(i.slug ?? "").toLowerCase(); const v = validateSlug(slug);
    if (!v.ok) throw new DomainError("PORTAL_SLUG_INVALID", `slug refused: ${v.reason}`);
    const name = typeof i.displayName === "string" ? i.displayName.trim() : ""; if (!name || name.length > 120) throw new DomainError("BAD_REQUEST", "displayName is required (at most 120 characters)");
    const color = i.primaryColor === undefined ? DEFAULT_COLOR : String(i.primaryColor); if (!isHexColor(color)) throw new DomainError("PORTAL_COLOR_INVALID", "primaryColor must be a 6-digit hex colour");
    const logo = optText(i.logoAssetPath, 300, "logoAssetPath"); if (logo && !isLogoPath(logo)) throw new DomainError("PORTAL_LOGO_INVALID", "the logo must be an uploaded asset path of this site");
    const origins = i.allowedWidgetOrigins === undefined ? [] : i.allowedWidgetOrigins; if (!Array.isArray(origins) || origins.length > 20 || origins.some((o) => typeof o !== "string" || !isWidgetOrigin(o))) throw new DomainError("PORTAL_ORIGIN_INVALID", "widget origins must be https origins");
    const svc = validateServices(i.services); if (!svc.ok) throw new DomainError("PORTAL_SERVICES_INVALID", "services need a name, a whole-number price in minor units or none, and a 3-letter currency");
    const poweredBy = i.poweredBy === undefined ? true : i.poweredBy === true; // the Kiorly credit stays on unless the practice explicitly turns it off
    const r = (await x.c.query(
      `insert into passport_portal_profiles(org_id,slug,display_name,primary_color,logo_asset_path,powered_by,services,hours,directions,public_contact,allowed_widget_origins,return_hosts)
       values($1,$2,$3,$4,$5,$6,$7,$8,$9,$10,$11,$12)
       on conflict (org_id) do update set slug=$2, display_name=$3, primary_color=$4, logo_asset_path=$5, powered_by=$6, services=$7, hours=$8, directions=$9, public_contact=$10, allowed_widget_origins=$11, return_hosts=$12, updated_at=now()
       returning *`,
      [x.orgId, slug, name, color, logo, poweredBy, JSON.stringify(svc.value), optText(i.hours, 300, "hours"), optText(i.directions, 500, "directions"), optText(i.publicContact, 120, "publicContact"), origins, hostList(i.returnHosts, "returnHosts")])).rows[0];
    return { id: x.orgId, ...staffView(r) };
  });
  const save = async (p: Parameters<typeof upsertOp>[0], i: Rec, key?: string) => {
    try { return await upsertOp(p, i, key); } catch (e) { if ((e as { code?: string })?.code === "DUPLICATE") throw new DomainError("PORTAL_SLUG_TAKEN", "slug unavailable"); throw e; }
  };

  const setStatus = (status: "PUBLISHED" | "UNPUBLISHED") => op({ name: status === "PUBLISHED" ? "passport-portal-publish" : "passport-portal-unpublish", perm: ["dental.admin"], write: true, flag: PORTAL_FLAG, entity: "passport-portal" }, async (x) => {
    const p = (await x.c.query("select * from passport_portal_profiles where org_id=$1 for update", [x.orgId])).rows[0]; if (!p) throw new DomainError("NOT_FOUND", "no portal draft yet");
    if (status === "PUBLISHED" && (!p.display_name || (p.services as unknown[]).length === 0)) throw new DomainError("PORTAL_NOT_READY", "add a name and at least one public service before publishing");
    const r = (await x.c.query("update passport_portal_profiles set status=$2, published_at=case when $2='PUBLISHED' then $3::timestamptz else published_at end, updated_at=now() where org_id=$1 returning *", [x.orgId, status, x.now])).rows[0];
    await audit(x.c, x.orgId, x.p.userId, `PASSPORT_PORTAL_${status}`, "passport_portal", x.orgId, { slug: r.slug });
    return { id: x.orgId, ...staffView(r) };
  });
  const publish = setStatus("PUBLISHED"); const unpublish = setStatus("UNPUBLISHED");

  /** Print-ready QR payloads for the practice's page (branch, practitioner, poster, invoice, prescription sources). The URL carries the slug and a source label only. */
  const qr = op({ name: "passport-portal-qr", perm: ["dental.admin"] }, async (x, i: Rec) => {
    gate(x);
    const source = String(i.source ?? "poster") as QrSource; if (!QR_SOURCES.includes(source)) throw new DomainError("BAD_REQUEST", `source must be one of ${QR_SOURCES.join(", ")}`);
    const r = (await x.c.query("select slug, status from passport_portal_profiles where org_id=$1", [x.orgId])).rows[0]; if (!r) throw new DomainError("NOT_FOUND", "no portal draft yet");
    const base = (d.publicBaseUrl ?? "").replace(/\/$/, ""); if (!base) throw new DomainError("NOT_CONFIGURED", "the public URL (KD_PUBLIC_URL) is not set on this deployment");
    const url = publicQrUrl(base, r.slug, source);
    return { url, svg: qrSvg(url, "QR"), status: r.status as PortalStatus, indexable: false };
  });

  /** Public lookup. null for everything that is not a PUBLISHED page of an active practice with the flag ON (the caller answers one 404). */
  async function publicPortal(slug: string): Promise<PublicPortal | null> {
    if (!/^[a-z0-9-]{3,40}$/.test(slug)) return null;
    return d.db.system(async (c) => {
      const p = (await c.query("select * from passport_portal_profiles where slug=$1", [slug])).rows[0]; if (!p) return null;
      const rows = (await c.query("select key, enabled, gate_evidence, updated_by, updated_at from flag_state where org_id=$1", [p.org_id])).rows;
      if (!effectiveFlags(rows).has(PORTAL_FLAG)) return null;
      const ents = (await c.query("select key from entitlements where org_id=$1 and granted", [p.org_id])).rows.map((r) => r.key as string);
      if (activationOf(rows, ents).state !== "ACTIVE") return null; // the clinical-safety gate (GDN1) is not weakened: a practice that is not activated has no public page
      return publicProjection({ ...staffView(p), status: p.status } as PortalRow);
    });
  }
  return { passportPortalGet: get, passportPortalSave: save, passportPortalPublish: publish, passportPortalUnpublish: unpublish, passportPortalQr: qr, passportPortalPublic: publicPortal };
}
