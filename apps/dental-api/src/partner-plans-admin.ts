/**
 * R10-15 — signed Control Center commercial administration for Dental PlanPrice.
 * Same KIORLY_PLANS_ADMIN_* HMAC family as billing-subscriptions / Pharmacy PlatformAdminHmacGuard.
 * Routes (Dental marketplace partner prefix — do not invent Pharmacy's bare /marketplace/v1):
 *   GET  /api/v1/marketplace/v1/plans
 *   POST /api/v1/marketplace/v1/plans/prices  (preview: true | approved publish)
 * Amounts are never invented here; Egypt production amounts stay FA-11 / founder-gated.
 */
import { nextPlanPrice, PriceBookError, toMinor } from "@kiorly/commerce-kernel";
import type { Db } from "./db.ts";

/**
 * Dental SaaS catalogue editions (must match subscription.ts dentalCatalog — LITE + DENTAL_PRO).
 * Not Pharmacy/Lab PRO/CHAIN. LITE is unpaid; paid publish requires DENTAL_PRO (same as setPlanPrice).
 */
export const DENTAL_PRICE_EDITIONS = ["LITE", "DENTAL_PRO"] as const;
const PAID_EDITIONS: readonly string[] = ["DENTAL_PRO"];
const INTERVALS = ["MONTHLY", "ANNUAL"] as const;
const MONEY = /^\d{1,12}(\.\d{1,2})?$/;
const MARKET = /^[A-Z]{2}$/;
const CURRENCY = /^[A-Z]{3}$/;
const REF = /^[A-Za-z0-9_@.\-]{1,80}$/;

type SegRow = { id: string; priceVersion: number; validFrom: Date; validTo: Date | null; amount: string; currency: string; proposalId: string | null; proposedBy: string | null; publishedBy: string | null; createdAt: string; edition: string; marketCode: string; interval: string };

function fromMinor(n: number): string {
  return (Number(n) / 100).toFixed(2);
}

function priceId(edition: string, market: string, interval: string, validFrom: Date): string {
  return `${edition}|${market}|${interval}|${validFrom.toISOString()}`;
}

function rowView(r: {
  edition: string; market_code: string; billing_interval: string; amount_minor: string | number; currency: string;
  valid_from: Date; valid_to: Date | null; created_by: string; proposal_id: string | null; proposed_by: string | null; price_version: number;
}): Record<string, unknown> {
  const validFrom = new Date(r.valid_from);
  return {
    id: priceId(r.edition, r.market_code, r.billing_interval, validFrom),
    edition: r.edition,
    marketCode: r.market_code,
    interval: r.billing_interval,
    currency: r.currency,
    amount: fromMinor(Number(r.amount_minor)),
    validFrom: validFrom.toISOString(),
    validTo: r.valid_to ? new Date(r.valid_to).toISOString() : null,
    priceVersion: r.price_version,
    proposalId: r.proposal_id,
    proposedBy: r.proposed_by,
    publishedBy: r.created_by,
    createdAt: validFrom.toISOString(),
  };
}

async function loadSegment(db: Db, edition: string, marketCode: string, interval: string): Promise<SegRow[]> {
  const rows = await db.system(async (c) =>
    (await c.query(
      `select edition, market_code, billing_interval, amount_minor, currency, valid_from, valid_to, created_by, proposal_id, proposed_by,
              row_number() over (partition by edition, market_code, billing_interval order by valid_from asc)::int as price_version
       from plan_prices
       where edition=$1 and market_code=$2 and billing_interval=$3
       order by valid_from asc`,
      [edition, marketCode, interval],
    )).rows as Record<string, unknown>[]);
  return rows.map((r) => {
    const validFrom = new Date(r.valid_from as string);
    return {
      id: priceId(String(r.edition), String(r.market_code), String(r.billing_interval), validFrom),
      edition: String(r.edition),
      marketCode: String(r.market_code),
      interval: String(r.billing_interval),
      priceVersion: Number(r.price_version),
      validFrom,
      validTo: r.valid_to ? new Date(r.valid_to as string) : null,
      amount: fromMinor(Number(r.amount_minor)),
      currency: String(r.currency),
      proposalId: (r.proposal_id as string | null) ?? null,
      proposedBy: (r.proposed_by as string | null) ?? null,
      publishedBy: String(r.created_by),
      createdAt: validFrom.toISOString(),
    };
  });
}

function parseRequest(raw: unknown, now: Date): {
  edition: string; marketCode: string; interval: (typeof INTERVALS)[number]; currency: string; amount: string;
  validFrom: Date; preview: boolean; actorId: string; approval: { proposalId: string; proposedBy: string } | null;
} {
  const b = (raw && typeof raw === "object" && !Array.isArray(raw) ? raw : {}) as Record<string, unknown>;
  const s = (v: unknown) => (typeof v === "string" ? v.trim() : typeof v === "number" ? String(v) : "");
  const edition = s(b.edition).toUpperCase();
  if (!(DENTAL_PRICE_EDITIONS as readonly string[]).includes(edition)) {
    throw { status: 400, body: { code: "INVALID_EDITION", message: `edition must be one of ${DENTAL_PRICE_EDITIONS.join(", ")} (Dental SaaS catalogue)` } };
  }
  const marketCode = s(b.marketCode).toUpperCase();
  if (!MARKET.test(marketCode)) throw { status: 400, body: { code: "INVALID_MARKET", message: "marketCode must be a two-letter country code" } };
  const interval = s(b.interval).toUpperCase();
  if (!(INTERVALS as readonly string[]).includes(interval)) throw { status: 400, body: { code: "INVALID_INTERVAL", message: "interval must be MONTHLY or ANNUAL" } };
  const currency = s(b.currency).toUpperCase();
  if (!CURRENCY.test(currency)) throw { status: 400, body: { code: "INVALID_CURRENCY", message: "currency must be a three-letter code" } };
  const amount = s(b.amount);
  if (!MONEY.test(amount)) throw { status: 400, body: { code: "INVALID_AMOUNT", message: "amount must be digits with at most two decimals" } };
  let validFrom = now;
  if (b.validFrom !== undefined && b.validFrom !== null && b.validFrom !== "") {
    const d = new Date(s(b.validFrom));
    if (Number.isNaN(d.getTime())) throw { status: 400, body: { code: "INVALID_VALID_FROM", message: "validFrom is not a date" } };
    validFrom = d.getTime() < now.getTime() ? now : d;
  }
  const actor = (b.actor && typeof b.actor === "object" ? b.actor : {}) as Record<string, unknown>;
  const actorId = s(actor.id);
  if (!REF.test(actorId)) throw { status: 400, body: { code: "ACTOR_REQUIRED", message: "the acting console user is required" } };
  const preview = b.preview === true;
  let approval: { proposalId: string; proposedBy: string } | null = null;
  if (!preview) {
    if (!PAID_EDITIONS.includes(edition)) {
      throw { status: 400, body: { code: "INVALID_EDITION", message: "a paid edition is required (LITE has no PlanPrice publish path)" } };
    }
    const a = (b.approval && typeof b.approval === "object" ? b.approval : {}) as Record<string, unknown>;
    const proposalId = s(a.proposalId), proposedBy = s(a.proposedBy);
    if (!REF.test(proposalId) || !REF.test(proposedBy)) throw { status: 400, body: { code: "APPROVAL_REQUIRED", message: "a price is published only from an approved proposal (proposalId and proposedBy)" } };
    if (proposedBy === actorId) throw { status: 403, body: { code: "TWO_PERSON_RULE", message: "The person who proposed a price cannot approve it" } };
    approval = { proposalId, proposedBy };
  }
  return { edition, marketCode, interval: interval as (typeof INTERVALS)[number], currency, amount, validFrom, preview, actorId, approval };
}

export async function plansOverview(db: Db): Promise<{ editions: string[]; prices: Record<string, unknown>[]; organisations: Array<{ edition: string; marketCode: string; count: number }> }> {
  const [priceRows, orgs] = await Promise.all([
    db.system(async (c) =>
      (await c.query(
        `select edition, market_code, billing_interval, amount_minor, currency, valid_from, valid_to, created_by, proposal_id, proposed_by,
                row_number() over (partition by edition, market_code, billing_interval order by valid_from asc)::int as price_version
         from plan_prices
         order by edition, market_code, billing_interval, valid_from desc`,
      )).rows as Record<string, unknown>[]),
    db.system(async (c) =>
      (await c.query(`select edition, market_code, count(*)::int as count from organizations group by edition, market_code`)).rows as { edition: string; market_code: string; count: number }[]),
  ]);
  return {
    editions: [...DENTAL_PRICE_EDITIONS],
    prices: priceRows.map((r) => rowView({
      edition: String(r.edition),
      market_code: String(r.market_code),
      billing_interval: String(r.billing_interval),
      amount_minor: r.amount_minor as string | number,
      currency: String(r.currency),
      valid_from: new Date(r.valid_from as string),
      valid_to: r.valid_to ? new Date(r.valid_to as string) : null,
      created_by: String(r.created_by),
      proposal_id: (r.proposal_id as string | null) ?? null,
      proposed_by: (r.proposed_by as string | null) ?? null,
      price_version: Number(r.price_version),
    })),
    organisations: orgs.map((o) => ({ edition: o.edition, marketCode: o.market_code, count: o.count })),
  };
}

export async function plansPriceRequest(db: Db, rawBody: string, now = new Date()): Promise<{ status: number; body: unknown }> {
  let parsed: unknown;
  try { parsed = rawBody ? JSON.parse(rawBody) : {}; } catch { return { status: 400, body: { code: "INVALID_JSON", message: "body must be JSON" } }; }
  let q: ReturnType<typeof parseRequest>;
  try { q = parseRequest(parsed, now); } catch (e) {
    const err = e as { status?: number; body?: unknown };
    if (err.status && err.body) return { status: err.status, body: err.body };
    throw e;
  }
  const seg = await loadSegment(db, q.edition, q.marketCode, q.interval);

  if (q.preview) {
    const kernelPrices = seg.map((r) => ({
      edition: q.edition, marketCode: q.marketCode, interval: q.interval as "MONTHLY" | "ANNUAL",
      amountMinor: toMinor(r.amount, r.currency), currency: r.currency, validFrom: r.validFrom, validTo: r.validTo,
    }));
    let next;
    try {
      next = nextPlanPrice(kernelPrices, {
        edition: q.edition, marketCode: q.marketCode, interval: q.interval,
        amountMinor: toMinor(q.amount, q.currency), currency: q.currency, at: q.validFrom,
      });
    } catch (e) {
      if (e instanceof PriceBookError && e.code === "PRICE_NOT_AFTER_LATEST") {
        const newest = seg.reduce<SegRow | null>((m, r) => (!m || r.validFrom > m.validFrom ? r : m), null);
        return { status: 409, body: { code: "PRICE_NOT_AFTER_LATEST", message: "The new price must start after the newest existing version of this plan, market and period", details: { newestValidFrom: String(e.details?.newestEffectiveFrom), newestVersion: newest?.priceVersion ?? null } } };
      }
      if (e instanceof PriceBookError && e.code === "PRICE_CURRENCY_MISMATCH") {
        return { status: 409, body: { code: "PRICE_CURRENCY_MISMATCH", message: "This plan, market and period is priced in another currency", details: e.details } };
      }
      throw e;
    }
    void next;
    const count = await db.system(async (c) =>
      Number((await c.query(`select count(*)::int as n from organizations where edition=$1 and market_code=$2`, [q.edition, q.marketCode])).rows[0]?.n ?? 0));
    const current = seg.filter((r) => r.validTo === null).sort((a, b) => b.validFrom.getTime() - a.validFrom.getTime())[0] ?? null;
    const priceVersion = seg.reduce((m, r) => Math.max(m, r.priceVersion), 0) + 1;
    return {
      status: 200,
      body: {
        preview: true,
        priceVersion,
        supersedes: !!current,
        validFrom: q.validFrom.toISOString(),
        impact: {
          organisationsAffected: count,
          from: current ? { amount: current.amount, currency: current.currency, priceVersion: current.priceVersion } : null,
          to: { amount: q.amount, currency: q.currency },
        },
      },
    };
  }

  const approval = q.approval!;
  const existing = await db.system(async (c) =>
    (await c.query(`select edition, market_code, billing_interval, amount_minor, currency, valid_from, valid_to, created_by, proposal_id, proposed_by,
                            row_number() over (partition by edition, market_code, billing_interval order by valid_from asc)::int as price_version
                     from plan_prices where proposal_id=$1`, [approval.proposalId])).rows[0] as Record<string, unknown> | undefined);
  if (existing) {
    return {
      status: 200,
      body: {
        published: true,
        idempotent: true,
        price: rowView({
          edition: String(existing.edition),
          market_code: String(existing.market_code),
          billing_interval: String(existing.billing_interval),
          amount_minor: existing.amount_minor as string | number,
          currency: String(existing.currency),
          valid_from: new Date(existing.valid_from as string),
          valid_to: existing.valid_to ? new Date(existing.valid_to as string) : null,
          created_by: String(existing.created_by),
          proposal_id: (existing.proposal_id as string | null) ?? null,
          proposed_by: (existing.proposed_by as string | null) ?? null,
          price_version: Number(existing.price_version),
        }),
      },
    };
  }

  const kernelPrices = seg.map((r) => ({
    edition: q.edition, marketCode: q.marketCode, interval: q.interval as "MONTHLY" | "ANNUAL",
    amountMinor: toMinor(r.amount, r.currency), currency: r.currency, validFrom: r.validFrom, validTo: r.validTo,
  }));
  let closeFrom: Date | null = null;
  try {
    const next = nextPlanPrice(kernelPrices, {
      edition: q.edition, marketCode: q.marketCode, interval: q.interval,
      amountMinor: toMinor(q.amount, q.currency), currency: q.currency, at: q.validFrom,
    });
    closeFrom = next.close?.validFrom ?? null;
  } catch (e) {
    if (e instanceof PriceBookError && e.code === "PRICE_NOT_AFTER_LATEST") {
      const newest = seg.reduce<SegRow | null>((m, r) => (!m || r.validFrom > m.validFrom ? r : m), null);
      return { status: 409, body: { code: "PRICE_NOT_AFTER_LATEST", message: "The new price must start after the newest existing version of this plan, market and period", details: { newestValidFrom: String(e.details?.newestEffectiveFrom), newestVersion: newest?.priceVersion ?? null } } };
    }
    if (e instanceof PriceBookError && e.code === "PRICE_CURRENCY_MISMATCH") {
      return { status: 409, body: { code: "PRICE_CURRENCY_MISMATCH", message: "This plan, market and period is priced in another currency", details: e.details } };
    }
    throw e;
  }

  const amountMinor = toMinor(q.amount, q.currency);
  try {
    await db.system(async (c) => {
      if (closeFrom) {
        await c.query(
          `update plan_prices set valid_to=$5
           where edition=$1 and market_code=$2 and billing_interval=$3 and valid_to is null and valid_from=$4`,
          [q.edition, q.marketCode, q.interval, closeFrom, q.validFrom],
        );
      } else {
        await c.query(
          `update plan_prices set valid_to=$4
           where edition=$1 and market_code=$2 and billing_interval=$3 and valid_to is null`,
          [q.edition, q.marketCode, q.interval, q.validFrom],
        );
      }
      await c.query(
        `insert into plan_prices(edition, market_code, billing_interval, amount_minor, currency, valid_from, created_by, proposal_id, proposed_by)
         values($1,$2,$3,$4,$5,$6,$7,$8,$9)`,
        [q.edition, q.marketCode, q.interval, amountMinor, q.currency, q.validFrom, q.actorId, approval.proposalId, approval.proposedBy],
      );
    });
  } catch (e) {
    const again = await db.system(async (c) =>
      (await c.query(`select edition, market_code, billing_interval, amount_minor, currency, valid_from, valid_to, created_by, proposal_id, proposed_by,
                              row_number() over (partition by edition, market_code, billing_interval order by valid_from asc)::int as price_version
                       from plan_prices where proposal_id=$1`, [approval.proposalId])).rows[0] as Record<string, unknown> | undefined);
    if (again) {
      return {
        status: 200,
        body: {
          published: true,
          idempotent: true,
          price: rowView({
            edition: String(again.edition),
            market_code: String(again.market_code),
            billing_interval: String(again.billing_interval),
            amount_minor: again.amount_minor as string | number,
            currency: String(again.currency),
            valid_from: new Date(again.valid_from as string),
            valid_to: again.valid_to ? new Date(again.valid_to as string) : null,
            created_by: String(again.created_by),
            proposal_id: (again.proposal_id as string | null) ?? null,
            proposed_by: (again.proposed_by as string | null) ?? null,
            price_version: Number(again.price_version),
          }),
        },
      };
    }
    throw e;
  }

  const published = await db.system(async (c) =>
    (await c.query(`select edition, market_code, billing_interval, amount_minor, currency, valid_from, valid_to, created_by, proposal_id, proposed_by,
                            row_number() over (partition by edition, market_code, billing_interval order by valid_from asc)::int as price_version
                     from plan_prices where proposal_id=$1`, [approval.proposalId])).rows[0] as Record<string, unknown>);
  return {
    status: 200,
    body: {
      published: true,
      idempotent: false,
      price: rowView({
        edition: String(published.edition),
        market_code: String(published.market_code),
        billing_interval: String(published.billing_interval),
        amount_minor: published.amount_minor as string | number,
        currency: String(published.currency),
        valid_from: new Date(published.valid_from as string),
        valid_to: published.valid_to ? new Date(published.valid_to as string) : null,
        created_by: String(published.created_by),
        proposal_id: (published.proposal_id as string | null) ?? null,
        proposed_by: (published.proposed_by as string | null) ?? null,
        price_version: Number(published.price_version),
      }),
    },
  };
}
