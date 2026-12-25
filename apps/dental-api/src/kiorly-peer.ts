/**
 * W511 (Business-without-Marketplace, D1, Dental; pattern of Pharmacy PR 108 and Lab PR 81): which Kiorly host an outbound caller may use, and no silent
 * loopback in production. Order: `KIORLY_MARKETPLACE_BASE_URL` (new, optional), `KIORLY_BASE_URL`, `KIORLY_API_URL` (unchanged), then the developer
 * loopback host outside production only. Production with nothing configured returns `null` and the caller answers its own typed refusal before any send.
 */
type Env = Record<string, string | undefined>;
export const KIORLY_DEV_HOST = "http://localhost:4000";
const clean = (v: string | undefined): string | undefined => { const t = v?.trim(); return t ? t : undefined; };
const strip = (u: string): string => u.replace(/\/+$/, "").replace(/\/api\/v1$/, "");

/** The Marketplace base URL (no trailing slash, no `/api/v1`), or `null` when production has none configured. */
export function kiorlyMarketplaceBase(env: Env = process.env): string | null {
  const explicit = clean(env.KIORLY_MARKETPLACE_BASE_URL) ?? clean(env.KIORLY_BASE_URL) ?? clean(env.KIORLY_API_URL);
  if (explicit) return strip(explicit);
  return env.KD_MODE === "production" ? null : KIORLY_DEV_HOST;
}
