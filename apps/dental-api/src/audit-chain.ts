import { auditChain } from "@kiorex/engines";
import { DEFAULT_SEAL_MARGIN_MS, sealAuditChainWith, verifyAuditChainWith } from "@kiorly/vertical-framework";
import type { AuditChainEngine } from "@kiorly/vertical-framework";
import type { Op } from "./core.ts";
import { verifyAuditChain } from "./db.ts";
import type { Db, Tx } from "./db.ts";

/**
 * E48 on the shared engine: sealing and verification are @kiorex/engines `auditChain` (sealAudit, verifyAudit). This file is only the storage adapter for the
 * audit_log and audit_chain_seals tables and the permission gate. A seal covers rows older than the margin (default 5 minutes), so a transaction still in flight is never sealed.
 * Before sealing, the per-row hash chain written by audit() is checked too: a broken chain is never sealed.
 */
export { DEFAULT_SEAL_MARGIN_MS } from "@kiorly/vertical-framework";
/** S24: the storage adapter is KVF `SqlAuditChainStore` (same audit_log and audit_chain_seals table contract); the engine is @kiorex/engines auditChain. */
const ENGINE = { verifyAudit: auditChain.verifyAudit, sealAudit: auditChain.sealAudit } as unknown as AuditChainEngine<Awaited<ReturnType<typeof auditChain.verifyAudit>>, Awaited<ReturnType<typeof auditChain.sealAudit>>>;
export const verifyChain = (c: Tx, orgId: string) => verifyAuditChainWith(ENGINE, verifyAuditChain as never, c as never, orgId);
export const sealChain = (c: Tx, orgId: string, by: string, marginMs: number) => sealAuditChainWith(ENGINE, verifyAuditChain as never, c as never, orgId, by, marginMs);

export function auditChainApi(db: Db, op: Op, opts: { sealMarginMs?: number } = {}) {
  const margin = opts.sealMarginMs ?? DEFAULT_SEAL_MARGIN_MS;
  const verify = op({ name: "verify-audit-chain", perm: ["dental.audit.verify"], entity: "audit" }, async (x) => verifyChain(x.c, x.orgId));
  const seal = op({ name: "seal-audit-chain", perm: ["dental.audit.verify"], write: true, admin: true, entity: "audit" }, async (x) => sealChain(x.c, x.orgId, x.p.userId, margin));
  /** Scheduled verify-and-seal for every organisation with audit entries; a chain that does not verify is reported by organisation id and never sealed. Wired in main.ts only when KD_AUDIT_SEAL_MINUTES is set. */
  async function auditSealTick(): Promise<{ sealed: number; verified: number; broken: string[] }> {
    const orgs = (await db.system(async (c) => (await c.query("select distinct org_id from audit_log")).rows)).map((r) => r.org_id as string);
    const out = { sealed: 0, verified: 0, broken: [] as string[] };
    for (const orgId of orgs) {
      if (!(await db.system((c) => verifyChain(c, orgId))).ok) { out.broken.push(orgId); continue; }
      out.verified++;
      const r = await db.system((c) => sealChain(c, orgId, "system:scheduled-seal", margin)); if (r.sealed) out.sealed++;
    }
    return out;
  }
  return { auditChainVerify: verify, auditChainSeal: seal, auditSealTick };
}
