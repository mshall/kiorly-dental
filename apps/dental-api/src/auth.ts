import { createHmac, timingSafeEqual } from "node:crypto";
import { DomainError } from "@kiorly/vertical-framework";

export type Role = "STAFF" | "SERVICE" | "PATIENT" | "KIORLY_ADMIN";
export interface Principal {
  userId: string; orgId: string; role: Role; permissions: string[];
  /** Identity claims come from the identity engine (Kiorly Passport), never from request bodies. */
  credentialStatus?: "VERIFIED" | "UNVERIFIED" | "EXPIRED" | "SUSPENDED";
  /** PATIENT tokens only: the practice's patient reference this token speaks for (set by the identity engine, never by a request body). A patient token reaches only /v1/me/ routes. */
  patientRef?: string;
  /** Set only by the server for a signed Kiorly `/vertical/v1` call (vertical.ts): Kiorly has verified the patient, so no Dental account link is needed. */
  via?: "KIOREX_VERTICAL";
}
const b64 = (b: Buffer | string) => Buffer.from(b).toString("base64url");

/** Short-lived HMAC dev token. Production uses Kiorly Passport OIDC tokens behind the same `Principal` shape. */
export function requirePermission(p: Principal, permission: string): void {
  if (!p.permissions.includes(permission)) throw new DomainError("FORBIDDEN", `missing ${permission}`);
}
export function requireRole(p: Principal, ...roles: Role[]): void {
  if (!roles.includes(p.role)) throw new DomainError("FORBIDDEN", `role ${p.role} not allowed`);
}

export class TokenService {
  private readonly secret: string;
  constructor(secret: string | undefined) {
    if (!secret || secret.length < 32) throw new DomainError("TOKEN_SECRET_MISSING", "token secret must be at least 32 characters");
    this.secret = secret;
  }
  sign(p: Principal, ttlSeconds: number, nowMs = Date.now()): string {
    const body = b64(JSON.stringify({ ...p, exp: Math.floor(nowMs / 1000) + ttlSeconds }));
    return `${body}.${createHmac("sha256", this.secret).update(body).digest("base64url")}`;
  }
  verify(token: string | undefined, nowMs = Date.now()): Principal {
    if (!token) throw new DomainError("UNAUTHENTICATED", "missing token");
    const [body, mac] = token.split(".");
    if (!body || !mac) throw new DomainError("UNAUTHENTICATED", "malformed token");
    const exp = createHmac("sha256", this.secret).update(body).digest("base64url");
    if (exp.length !== mac.length || !timingSafeEqual(Buffer.from(exp), Buffer.from(mac))) throw new DomainError("UNAUTHENTICATED", "bad signature");
    let claims: Principal & { exp: number };
    try { claims = JSON.parse(Buffer.from(body, "base64url").toString()); } catch { throw new DomainError("UNAUTHENTICATED", "malformed token"); }
    if (!claims.userId || !claims.orgId || !(claims.exp * 1000 > nowMs)) throw new DomainError("UNAUTHENTICATED", "token expired or incomplete");
    delete claims.via; // only a signed /vertical/v1 call (vertical.ts) sets this marker, never a bearer token
    return claims;
  }
}
