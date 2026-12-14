/**
 * CLOSE-017 / CLOSE-020 / FINAL-GAP-12 / R10-15 — signed Marketplace partner doors for Dental.
 * Uses KIORLY_PLANS_ADMIN_* HMAC (same door family as Pharmacy/Lab PlatformAdmin plan administration).
 * Billing SoT: org_subscriptions × plan_prices via commerce-kernel (authoritative). Adoption: completed visits only.
 * Commercial admin (R10-15): GET/POST /api/v1/marketplace/v1/plans[+ /prices] — never invents Egypt production amounts.
 */
import { verifyKiorlyRequest, KIORLY_HEADERS } from "@kiorly/contracts";
import { timingSafeEqual } from "node:crypto";
import type { Db } from "./db.ts";
import { assembleDentalBillingReadSnapshot, type DentalOrgBillingFact } from "./billing-projection.core.ts";
import { plansOverview, plansPriceRequest } from "./partner-plans-admin.ts";

function plansAdminCred(env: NodeJS.ProcessEnv): { key: string; secret: string } | null {
  const key = (env.KIORLY_PLANS_ADMIN_CLIENT_KEY ?? env.KD_PLANS_ADMIN_CLIENT_KEY ?? "").trim();
  const secret = (env.KIORLY_PLANS_ADMIN_CLIENT_SECRET ?? env.KD_PLANS_ADMIN_CLIENT_SECRET ?? "").trim();
  if (!key || !secret || key.length < 8 || secret.length < 24) return null;
  return { key, secret };
}

const nonces = new Map<string, number>();

function verifyPlansAdmin(req: { headers: Record<string, string | string[] | undefined>; method: string; path: string; body?: string }): boolean {
  const cred = plansAdminCred(process.env);
  if (!cred) return false;
  const h = (n: string) => { const v = req.headers[n.toLowerCase()]; return Array.isArray(v) ? v[0] ?? "" : v ?? ""; };
  const key = h(KIORLY_HEADERS.clientKey);
  if (!key || key.length !== cred.key.length || !timingSafeEqual(Buffer.from(key), Buffer.from(cred.key))) return false;
  const v = verifyKiorlyRequest({ headers: req.headers as Record<string, string>, method: req.method, path: req.path, body: req.body ?? "", secret: cred.secret });
  if (!v.ok) return false;
  const nonce = h(KIORLY_HEADERS.nonce);
  const now = Date.now();
  for (const [n, t] of nonces) if (now - t > 10 * 60_000) nonces.delete(n);
  if (nonces.has(nonce)) return false;
  nonces.set(nonce, now);
  return true;
}

function utcDay(d: Date): string {
  return d.toISOString().slice(0, 10);
}

export async function handlePartnerMarketplaceRead(
  db: Db,
  req: { method: string; path: string; headers: Record<string, string | string[] | undefined>; query: URLSearchParams; rawBody?: string },
): Promise<{ status: number; body: unknown } | null> {
  if (!req.path.startsWith("/api/v1/marketplace/v1/")) return null;
  const path = req.path.split("?")[0]!;
  const method = req.method.toUpperCase();
  const isPlansGet = method === "GET" && path === "/api/v1/marketplace/v1/plans";
  const isPlansPost = method === "POST" && path === "/api/v1/marketplace/v1/plans/prices";
  const isBillingGet = method === "GET" && path.startsWith("/api/v1/marketplace/v1/billing-subscriptions");
  const isAdoptionGet = method === "GET" && path.startsWith("/api/v1/marketplace/v1/adoption-signals");
  if (!isPlansGet && !isPlansPost && !isBillingGet && !isAdoptionGet) {
    if (method === "GET" || method === "POST") {
      // Known marketplace prefix but unknown route: still enforce HMAC when configured (no open probing).
      if (!verifyPlansAdmin({ ...req, path, body: req.rawBody ?? "" })) {
        return plansAdminCred(process.env) ? { status: 401, body: { code: "HMAC_REJECTED" } } : { status: 404, body: { code: "NOT_FOUND" } };
      }
      return { status: 404, body: { code: "NOT_FOUND" } };
    }
    return null;
  }

  const bodyForSig = isPlansPost ? (req.rawBody ?? "") : "";
  if (!verifyPlansAdmin({ ...req, path, body: bodyForSig })) {
    return plansAdminCred(process.env) ? { status: 401, body: { code: "HMAC_REJECTED" } } : { status: 404, body: { code: "NOT_FOUND" } };
  }

  if (isPlansGet) {
    return { status: 200, body: await plansOverview(db) };
  }
  if (isPlansPost) {
    return plansPriceRequest(db, req.rawBody ?? "");
  }

  const market = (req.query.get("market") ?? "EG").trim().toUpperCase();
  const asOf = new Date();
  if (isBillingGet) {
    const rows = await db.system(async (c) =>
      (await c.query(
        `select s.org_id, s.status, s.billing_interval, o.market_code, o.edition,
                s.current_period_start, s.current_period_end, s.auto_renew, s.downgraded_to_lite_at,
                p.amount_minor, p.currency,
                coalesce((select array_agg(i.id order by i.issued_at desc) from subscription_invoices i where i.org_id = s.org_id), '{}') as invoice_ids
         from org_subscriptions s
         join organizations o on o.id = s.org_id
         left join lateral (
           select amount_minor, currency from plan_prices
           where edition = o.edition and market_code = o.market_code and billing_interval = s.billing_interval
             and valid_from <= $2 and (valid_to is null or valid_to > $2)
           order by valid_from desc limit 1
         ) p on true
         where o.market_code = $1`,
        [market, asOf],
      )).rows as Record<string, unknown>[]);
    const facts: DentalOrgBillingFact[] = rows.map((r) => ({
      orgId: String(r.org_id),
      externalOrgId: null,
      subscriptionId: String(r.org_id),
      status: String(r.status),
      interval: String(r.billing_interval),
      edition: String(r.edition),
      marketCode: String(r.market_code),
      currentPeriodStart: r.current_period_start ? new Date(r.current_period_start as string).toISOString() : null,
      currentPeriodEnd: r.current_period_end ? new Date(r.current_period_end as string).toISOString() : null,
      autoRenew: Boolean(r.auto_renew),
      downgradedToLiteAt: r.downgraded_to_lite_at ? new Date(r.downgraded_to_lite_at as string).toISOString() : null,
      planPriceAmount: r.amount_minor != null ? (Number(r.amount_minor) / 100).toFixed(2) : null,
      planPriceCurrency: (r.currency as string) ?? null,
      planPriceVersion: null,
      invoiceRefs: Array.isArray(r.invoice_ids) ? (r.invoice_ids as string[]) : [],
    }));
    return { status: 200, body: assembleDentalBillingReadSnapshot({ market, facts, asOf }) };
  }
  if (isAdoptionGet) {
    const w = Math.min(90, Math.max(1, Math.trunc(Number(req.query.get("windowDays")) || 90)));
    const windowStart = new Date(asOf.getTime() - w * 86_400_000);
    const rows = await db.system(async (c) =>
      (await c.query(
        `select a.org_id,
                count(*)::int as cnt,
                min(a.ends_at) as first_at,
                max(a.ends_at) as last_at
         from appointments a
         join organizations o on o.id = a.org_id
         where a.state = 'COMPLETED' and a.ends_at >= $1 and o.market_code = $2
         group by a.org_id`,
        [windowStart, market],
      )).rows as { org_id: string; cnt: number; first_at: Date; last_at: Date }[]);
    return {
      status: 200,
      body: {
        schema: "kiorly.adoption-signals-snapshot.v1",
        asOf: asOf.toISOString(),
        market,
        windowDays: w,
        guards: { aggregateCountsOnly: true, noPatientOrStaffIdentifiers: true },
        signals: rows.filter((r) => r.cnt > 0).map((r) => ({
          schema: "kiorly.adoption-signal.v1",
          canonicalOrgId: r.org_id,
          localOrgId: r.org_id,
          vertical: "DENTAL",
          workflowKind: "DENTAL_VISIT_COMPLETED",
          firstWorkflowOn: utcDay(new Date(r.first_at)),
          lastWorkflowOn: utcDay(new Date(r.last_at)),
          workflowsInWindow: r.cnt,
          windowDays: w,
        })),
      },
    };
  }
  return { status: 404, body: { code: "NOT_FOUND" } };
}
