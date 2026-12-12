import { REFERENCE_FEED_DEFAULT_PAGE, REFERENCE_FEED_PATH, KIORLY_HEADERS, signKiorlyRequest, validateReferenceFeedPage, verifyReferenceFeedPage, isValidDentalProcedureCode } from "@kiorly/contracts";
import type { ReferenceFeedItem, ReferenceFeedPage } from "@kiorly/contracts";
import { terminology } from "@kiorly/engines";
import { PROCEDURES } from "@kiorly/dental-domain";
import type { Db } from "./db.ts";
import type { Op } from "./core.ts";
import { withKiorlyEnv } from "./env-alias.ts";

/**
 * E20 (engine adoption gap): procedure codes through the shared engines `terminology`, fed by the Kiorly reference catalogue. Two code systems:
 *  - KD: Kiorly Dental's own working codes (the treatment plan and billing codes in use today), OPEN;
 *  - KXD: the Kiorly-curated DENTAL_PROCEDURE_CURATED list (contracts 1.70.0), mirrored read-only from the signed platform feed (each page validated and
 *    its signature verified; one transaction per snapshot; any failure keeps the previous version). Not CDT (paid ADA licence) and not SNOMED CT (no
 *    Egypt affiliate licence): those mappings are refused by the platform and never shown here.
 * The KXD list is empty until the founder records the dataset and a dentist reviews it (launch guide LG-REF-12): the screen then says "being licensed".
 * Mappings KD -> KXD are suggestions until a person reviews them; the engine only returns reviewed ones.
 */
export const KIND = "DENTAL_PROCEDURE_CURATED" as const;
const MAX_PAGES = 200, MAX_ITEMS = 50_000;
export interface FeedConn { baseUrl: string; key: string; secret: string }
export function feedConn(raw: NodeJS.ProcessEnv = process.env): FeedConn | null {
  const env = withKiorlyEnv(raw);
  const key = env.KIORLY_REFERENCE_FEED_CLIENT_KEY?.trim(), secret = env.KIORLY_REFERENCE_FEED_CLIENT_SECRET?.trim();
  if (!key || !secret || key.length < 8 || secret.length < 32) return null;
  let base = env.KIORLY_REFERENCE_FEED_URL?.trim();
  if (!base) { const api = env.KIORLY_API_URL?.trim(); if (!api) return null; try { base = `${new URL(api).origin}${REFERENCE_FEED_PATH}`; } catch { return null; } }
  return { baseUrl: base.replace(/\/$/, ""), key, secret };
}
export async function fetchSnapshot(conn: FeedConn, since: number, fetchImpl: typeof fetch = fetch) {
  const items: ReferenceFeedItem[] = []; let after: string | undefined; let first: ReferenceFeedPage | null = null;
  for (let n = 0; n < MAX_PAGES; n++) {
    const url = new URL(`${conn.baseUrl}/${KIND}/snapshot`); url.searchParams.set("since", String(since)); url.searchParams.set("limit", String(REFERENCE_FEED_DEFAULT_PAGE)); if (after) url.searchParams.set("after", after);
    const headers: Record<string, string> = { ...signKiorlyRequest({ clientKey: conn.key, clientSecret: conn.secret, method: "GET", path: url.pathname }).headers }; delete headers[KIORLY_HEADERS.clientSecret];
    const res = await fetchImpl(url, { headers, signal: AbortSignal.timeout(30_000) }); if (!res.ok) throw new Error(`feed HTTP ${res.status}`);
    const page = await res.json() as ReferenceFeedPage; const problems = validateReferenceFeedPage(page); if (problems.length) throw new Error(`feed page rejected: ${problems[0]}`);
    if (!verifyReferenceFeedPage(conn.secret, page)) throw new Error("feed page signature invalid");
    if (page.kind !== KIND || page.since !== since) throw new Error("feed page does not answer the request");
    first ??= page; items.push(...page.items); if (items.length > MAX_ITEMS) throw new Error("feed is larger than this product accepts");
    if (!page.nextAfter) return { catalogue: first.catalogue, snapshotSeq: first.snapshotSeq, items };
    after = page.nextAfter;
  }
  throw new Error("feed has too many pages");
}

export function terminologyApi(d: { db: Db; now: () => string; fetch?: typeof fetch; feed?: FeedConn | null }, op: Op) {
  const conn = () => (d.feed !== undefined ? d.feed : feedConn());
  /** Pulls the signed snapshot since the held sequence and applies it in one transaction; any failure leaves the previous version and records the error. */
  async function syncOnce(): Promise<{ status: "updated" | "unchanged" | "failed" | "not-configured"; snapshotSeq: number; fetched: number; error?: string }> {
    const c = conn(); const seq = Number((await d.db.system((x) => x.query("select snapshot_seq from reference_catalogue_state where kind=$1", [KIND]))).rows[0]?.snapshot_seq ?? 0);
    if (!c) return { status: "not-configured", snapshotSeq: seq, fetched: 0 };
    await d.db.system((x) => x.query("insert into reference_catalogue_state(kind,name,last_attempt_at) values($1,'Dental procedures (Kiorly curated)',now()) on conflict (kind) do update set last_attempt_at=now()", [KIND]));
    try {
      let snap = await fetchSnapshot(c, seq, d.fetch); if (snap.snapshotSeq < seq) snap = await fetchSnapshot(c, 0, d.fetch);
      const bad = snap.items.filter((i) => !isValidDentalProcedureCode(i.code)); if (bad.length) throw new Error(`invalid curated code ${bad[0]!.code}`);
      await d.db.system(async (x) => {
        for (const i of snap.items) { const p = i.payload as unknown as Record<string, unknown>;
          await x.query(`insert into reference_dental_procedures(item_key,version,status,code,name_en,name_ar,category,tooth_scope,surfaces_required,payload,snapshot_seq,source_name,source_as_of,licence_code,updated_at) values($1,$2,$3,$4,$5,$6,$7,$8,$9,$10,$11,$12,$13,$14,now())
            on conflict (item_key) do update set version=excluded.version, status=excluded.status, code=excluded.code, name_en=excluded.name_en, name_ar=excluded.name_ar, category=excluded.category, tooth_scope=excluded.tooth_scope, surfaces_required=excluded.surfaces_required, payload=excluded.payload, snapshot_seq=excluded.snapshot_seq, source_name=excluded.source_name, source_as_of=excluded.source_as_of, licence_code=excluded.licence_code, updated_at=now()
            where excluded.version >= reference_dental_procedures.version`,
            [i.itemKey, i.version, i.status, i.code, i.nameEn, i.nameAr, String(p.category ?? "OTHER"), String(p.toothScope ?? "NONE"), p.surfacesRequired === true, JSON.stringify(i.payload), i.snapshotSeq, i.source.name, i.source.asOf, i.source.licenceCode]); }
        const cat = snap.catalogue;
        await x.query("update reference_catalogue_state set name=$2, name_ar=$3, licence_code=$4, attribution_text=$5, snapshot_seq=$6, as_of=$7, last_success_at=now(), last_error=null where kind=$1", [KIND, cat.name, cat.nameAr, cat.licenceCode, cat.attributionText, snap.snapshotSeq, cat.asOf]);
      });
      return { status: snap.items.length ? "updated" : "unchanged", snapshotSeq: snap.snapshotSeq, fetched: snap.items.length };
    } catch (e) {
      const msg = (e as Error).message.slice(0, 200); await d.db.system((x) => x.query("update reference_catalogue_state set last_error=$2 where kind=$1", [KIND, msg]));
      return { status: "failed", snapshotSeq: seq, fetched: 0, error: msg };
    }
  }
  /** The engines Terminology for this request: KD from the domain list, KXD from the mirror (ACTIVE items only). */
  async function build(c: { query(sql: string, p?: unknown[]): Promise<{ rows: Record<string, any>[] }> }) {
    const t = new terminology.Terminology();
    t.addSystem({ id: "KD", name: "Kiorly Dental working codes", version: "1", licence: "OPEN" });
    t.addSystem({ id: "KXD", name: "Kiorly curated dental procedures", version: "1", licence: "OPEN" });
    for (const p of PROCEDURES) t.addConcept({ system: "KD", code: p.code, display: { en: p.nameEn, ar: p.nameAr }, active: true });
    const rows = (await c.query("select code, name_en, name_ar, status from reference_dental_procedures where status='ACTIVE' order by code limit 5000")).rows;
    for (const r of rows) t.addConcept({ system: "KXD", code: String(r.code), display: { en: String(r.name_en), ar: String(r.name_ar ?? r.name_en) }, active: true });
    return { t, curated: rows.length };
  }
  const search = op({ name: "procedure-terminology", perm: ["dental.view"] }, async (x, q: { q?: string; lang?: string; system?: string }) => {
    const { t, curated } = await build(x.c); const lang = q.lang === "ar" ? "ar" : "en"; const text = String(q.q ?? "").slice(0, 80);
    const st = (await x.c.query("select name, name_ar, attribution_text, snapshot_seq, as_of, last_success_at from reference_catalogue_state where kind=$1", [KIND])).rows[0];
    const sys = q.system === "KXD" ? ["KXD"] : q.system === "KD" ? ["KD"] : ["KD", "KXD"];
    return {
      curated: { state: curated ? "AVAILABLE" : "BEING_LICENSED", count: curated, name: st?.name ?? "Dental procedures (Kiorly curated)", attribution: st?.attribution_text ?? "", snapshotSeq: Number(st?.snapshot_seq ?? 0), asOf: st?.as_of ?? null },
      results: sys.flatMap((s) => t.search(s, text, lang).slice(0, 50).map((c) => ({ system: c.system, code: c.code, name: c.display[lang] ?? c.display.en }))),
    };
  });
  const lookup = op({ name: "procedure-lookup", perm: ["dental.view"] }, async (x, q: { system: string; code: string }) => {
    const { t } = await build(x.c); const c = t.lookup(q.system === "KXD" ? "KXD" : "KD", String(q.code ?? "")); if (!c) return { found: false };
    return { found: true, system: c.system, code: c.code, display: c.display };
  });
  return { referenceSync: syncOnce, procedureSearch: search, procedureLookup: lookup };
}
