import { DomainError, staffAccess } from "@kiorly/vertical-framework";
import type { Db, Tx } from "./db.ts";
import type { Principal, TokenService } from "./auth.ts";
import { DEV_ROLES } from "./mobile.ts";
import { GateError } from "./core.ts";

/**
 * Kiorly Dental staff sign-in through Kiorex Passport (4 Dec 2026). Passport proves who the person is (OIDC code + PKCE, exchanged and verified here);
 * the practice decides access through staff_links (invite by phone and role, first sign-in binds the Passport subject, revoke ends it). The session is
 * the same short-lived product token the rest of the API already verifies. Configuration: KD_PASSPORT_ISSUER (+ optional KD_PASSPORT_WEB_CLIENT_ID,
 * KD_PASSPORT_JWKS_URL); without it the sign-in page shows Passport as unavailable and nothing here accepts a code.
 * The Kiorly staff mobile app signs in with the shared Passport client `kiorly` (KD_PASSPORT_MOBILE_CLIENT_ID, default "kiorly"; "none" turns it off):
 * `client: "mobile"` either hands a code to exchange (https app-link redirect) or the ID token the app got from Passport itself (its `kiorly://` redirect
 * cannot be exchanged here), which must carry the nonce the app sent. Audiences never mix: a web token is refused on the mobile path and the reverse.
 */
export const STAFF_ROLES = ["dentist", "hygienist", "assistant", "admin", "frontdesk", "billing"] as const;
/** Passport's shared membership vocabulary -> Dental staff roles (hints only; the staff link decides). Same words otherwise (dentist, hygienist, assistant, admin). */
const PASSPORT_ROLE: Record<string, string> = { front_desk: "frontdesk", finance: "billing" };
const SESSION_SECONDS = 3600; // 1 h, as Kiorly Lab: a revoked person keeps a session at most this long (product tokens are not looked up per request)

export function staffSignIn(db: Db, tokens: TokenService, env: NodeJS.ProcessEnv = process.env, o: { fetch?: typeof fetch } = {}) {
  // S24: the flow is KVF `staffAccess` (the same one Kiorly Radiology uses); Dental supplies only its configuration, roles and session claims.
  const a = staffAccess<Principal, Tx>(db, {
    product: "dental", issuer: env.KD_PASSPORT_ISSUER?.trim().replace(/\/+$/, "") || undefined, webClientId: env.KD_PASSPORT_WEB_CLIENT_ID?.trim() || "kiorly-dental-web", ...(env.KD_PASSPORT_JWKS_URL ? { jwksUrl: env.KD_PASSPORT_JWKS_URL } : {}),
    mobileClientId: (env.KD_PASSPORT_MOBILE_CLIENT_ID ?? "kiorly").trim(), tokenSecret: env.KD_TOKEN_SECRET, roles: STAFF_ROLES, passportRoleMap: PASSPORT_ROLE, adminPermission: "dental.admin",
    badInputCode: "BAD_REQUEST", placeNoun: "practice", sessionSeconds: SESSION_SECONDS, who: (p) => p,
    session: (l, seconds) => { const role = DEV_ROLES[l.role]; if (!role) throw new DomainError("FORBIDDEN", "unknown staff role"); return tokens.sign({ userId: l.userId, orgId: l.orgId, role: "STAFF", permissions: role.permissions }, seconds); },
  }, o);
  /** KVF errors that carry details (the organisation choice) become the API's GateError so the HTTP layer returns the details. */
  const wrap = <A extends unknown[], R>(f: (...x: A) => Promise<R>) => (...x: A): Promise<R> => f(...x).catch((e: unknown) => { if (e instanceof DomainError && (e as { details?: Record<string, unknown> }).details) throw new GateError(e.code, e.message, (e as unknown as { details: Record<string, unknown> }).details); throw e; });
  return { config: (devLogin: boolean) => a.config(devLogin), signIn: wrap(a.signIn), list: wrap(a.list), invite: wrap(a.invite), revoke: wrap(a.revoke) };
}
export type StaffSignIn = ReturnType<typeof staffSignIn>;
