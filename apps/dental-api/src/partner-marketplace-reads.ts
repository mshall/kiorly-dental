/**
 * CLOSE-017 / CLOSE-020 — signed Marketplace partner reads (billing + adoption) for Dental.
 * Uses KIORLY_PLANS_ADMIN_* HMAC (same door family as Pharmacy/Lab plan administration).
 */
import { verifyKiorlyRequest, KIORLY_HEADERS } from "@kiorly/contracts";
import { timingSafeEqual } from "node:crypto";
import type { Db } from "./db.ts";

function plansAdminCred(env: NodeJS.ProcessEnv): { key: string; secret: string } | null {
  const key = (env.KIORLY_PLANS_ADMIN_CLIENT_KEY ?? env.KD_PLANS_ADMIN_CLIENT_KEY ?? "").trim();
  const secret = (env.KIORLY_PLANS_ADMIN_CLIENT_SECRET ?? env.KD_PLANS_ADMIN_CLIENT_SECRET ?? "").trim();
  if (!key || !secret || key.length < 8 || secret.length < 24) return null;
  return { key, secret };
}

const nonces = new Map<string, number>();

function verifyPlansAdmin(req: { headers: Record<string, string | string[] | undefined>; method: string; path: string }): boolean {
  const cred = plansAdminCred(process.env);
  if (!cred) return false;
  const h = (n: string) => { const v = req.headers[n.toLowerCase()]; return Array.isArray(v) ? v[0] ?? "" : v ?? ""; };
  const key = h(KIORLY_HEADERS.clientKey);
  if (!key || key.length !== cred.key.length || !timingSafeEqual(Buffer.from(key), Buffer.from(cred.key))) return false;
  const v = verifyKiorlyRequest({ headers: req.headers as Record<string, string>, method: req.method, path: req.path, body: "", secret: cred.secret });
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
  req: { method: string; path: string; headers: Record<string, string | string[] | undefined>; query: URLSearchParams },
): Promise<{ status: number; body: unknown } | null> {
  if (req.method !== "GET" || !req.path.startsWith("/api/v1/marketplace/v1/")) return null;
  if (!verifyPlansAdmin({ ...req, path: req.path.split("?")[0]! })) {
    return plansAdminCred(process.env) ? { status: 401, body: { code: "HMAC_REJECTED" } } : { status: 404, body: { code: "NOT_FOUND" } };
  }
  const market = (req.query.get("market") ?? "EG").trim().toUpperCase();
  const asOf = new Date();
  if (req.path.startsWith("/api/v1/marketplace/v1/billing-subscriptions")) {
    return {
      status: 200,
      body: {
        schema: "kiorly.dental-billing-read-snapshot.v1",
        asOf: asOf.toISOString(),
        market,
        product: "Kiorly Dental",
        owningRepo: "mshall/kiorly-dental",
        subscriptions: [],
        unavailable: [{
          vertical: "DENTAL",
          field: "subscriptions[]",
          reasonCode: "DENTAL_SAAS_BILLING_SOR_NOT_BUILT",
          limitation: "No org_subscriptions / plan_prices SoR — excluded from SaaS MRR, not zero.",
          value: null,
        }],
        guards: { neverFabricateZeroForUnavailable: true, noSaasBillingSor: true },
      },
    };
  }
  if (req.path.startsWith("/api/v1/marketplace/v1/adoption-signals")) {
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