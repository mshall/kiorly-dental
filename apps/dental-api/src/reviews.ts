import { signKiorlyRequest } from "@kiorex/contracts";
import { DomainError, reviewsClient } from "@kiorly/vertical-framework";
import type { Ctx, Deps, Op, Rec } from "./core.ts";
import { audit } from "./db.ts";

/**
 * S08 provider replies (KVF 1.11 reviewsClient over the Kiorex partner API, ADR-108): the practice manager reads the patients' Kiorex reviews of this practice
 * and replies from Dental. Requests are signed with the practice's Kiorex client key and webhook secret (the same pair as the sv1 survey links), with
 * X-Kiorly-Org-Ref = the practice. The list is shown, never stored here; each reply is audited locally by review id and length only (Kiorex audits and
 * filters the text). dental.feedback must be on. Not configured (no KIOREX_API_URL) = an empty answer marked configured: false, not an error.
 */
export function reviewsApi(d: Deps, op: Op) {
  const k = d.kiorexReviews;
  const client = reviewsClient(k ? { baseUrl: k.baseUrl.replace(/\/+$/, ""), ...(k.fetch ? { fetch: k.fetch } : {}),
    sign: ({ method, path, body }) => signKiorlyRequest({ clientKey: k.clientKey, clientSecret: k.secret, method, path, ...(body ? { body } : {}) }).headers as Record<string, string> } : null);
  const gate = (x: Ctx) => { if (!x.flags.has("dental.feedback")) throw new DomainError("FEATURE_DISABLED", "dental.feedback is off for this practice"); };
  /** Defence in depth (one Kiorex client key may serve several practices): only reviews of this practice or its branches are shown or answered. */
  const ownRefs = async (x: Ctx) => new Set([x.orgId, ...(await x.c.query("select distinct branch_id from chairs where org_id=$1", [x.orgId])).rows.map((r) => String(r.branch_id))]);

  const list = op({ name: "kiorex-reviews-list", perm: ["dental.admin"] }, async (x, q: Rec) => {
    gate(x); if (!k) return { page: 1, total: 0, items: [], configured: false };
    const own = await ownRefs(x);
    const r = await client.listReviews(x.orgId, { page: Math.max(1, Math.min(500, Number(q.page ?? 1) || 1)), unreplied: q.unreplied === true || q.unreplied === "true" });
    const items = r.items.filter((it) => own.has(it.providerRef));
    return { ...r, items, configured: true, ...(items.length !== r.items.length ? { otherPracticesHidden: r.items.length - items.length } : {}) };
  });
  const reply = op({ name: "kiorex-review-reply", perm: ["dental.admin"], write: true, flag: "dental.feedback", entity: "kiorex-review" }, async (x, i: Rec) => {
    if (!k) throw new DomainError("NOT_CONFIGURED", "replies to Kiorex reviews are not configured on this deployment");
    const id = String(i.reviewId ?? ""); const own = await ownRefs(x); let found = false;
    for (let page = 1; page <= 10 && !found; page++) { // a reply only to a review of this practice (found in its own list)
      const r = await client.listReviews(x.orgId, { page }); const hit = r.items.find((it) => it.id === id);
      if (hit) { if (!own.has(hit.providerRef)) break; found = true; } else if (page * 20 >= r.total || !r.items.length) break;
    }
    if (!found) throw new DomainError("REVIEW_NOT_FOUND", "no review of this practice has that id");
    const out = await client.replyToReview(x.orgId, id, String(i.text ?? "")).catch((e: unknown) => { if (e instanceof DomainError && e.code === "INVALID_INPUT") throw new DomainError("BAD_REQUEST", e.message); throw e; }); // Dental's bad-input code
    await audit(x.c, x.orgId, x.p.userId, "REVIEW_REPLIED", "kiorex_review", id, { length: out.reply.text.length });
    return { id: out.id, reply: out.reply };
  });
  return { reviewsList: list, reviewReply: reply };
}
