import { createHash, randomBytes, timingSafeEqual } from "node:crypto";
import { DomainError } from "@kiorly/vertical-framework";
import { balance } from "@kiorly/dental-domain";
import type { Invoice } from "@kiorly/dental-domain";
import type { Principal } from "./auth.ts";
import { effectiveFlags, ident, num } from "./core.ts";
import type { Deps, Op, Rec } from "./core.ts";
import { vr, view } from "./vrecords.ts";

/**
 * S04 pay-by-link on Kiorly Pay, behind `dental.kiorly_pay` (always OFF until live payments are opened: PSP sandbox and Gate D). Billing staff make a link
 * for one issued invoice with something left to pay; the link carries a random secret (only its hash is stored), expires (7 days by default, 30 at most) and
 * can be revoked. Opening it shows only the practice, the invoice number and the amount due (no patient name, no items). Paying starts the same Kiorly Pay
 * patient flow as the app (amounts, idempotency, redirect allow-list, the invoice moves only on the platform's signed callback). Nothing is sent from here:
 * staff copy the link, or the MessagingHub sends it when dental.comms_via_hub is on.
 */
const sha = (s: string) => createHash("sha256").update(s).digest("hex");
const same = (a: string, b: string) => a.length === b.length && timingSafeEqual(Buffer.from(a), Buffer.from(b));

export function payLinksApi(d: Deps, op: Op, kp: { kpPatientStart: (p: Principal, i: Rec, key: string) => Promise<unknown> }) {
  const create = op({ name: "pay-link-create", perm: ["dental.billing.manage"], write: true, flag: "dental.kiorly_pay", entity: "invoice" }, async (x, i: Rec) => {
    const r = (await x.c.query("select invoice from invoices where org_id=$1 and id=$2", [x.orgId, ident(i.invoiceId, "invoiceId")])).rows[0]; if (!r) throw new DomainError("NOT_FOUND", "invoice");
    const inv = r.invoice as Invoice; if (inv.status !== "ISSUED") throw new DomainError("INVALID_TRANSITION", "only an issued invoice gets a payment link"); if (balance(inv) <= 0) throw new DomainError("NOTHING_DUE", "nothing is left to pay");
    const days = i.days === undefined ? 7 : num(i.days, "days"); if (days < 1 || days > 30) throw new DomainError("BAD_REQUEST", "a link lasts 1 to 30 days");
    const linkId = randomBytes(9).toString("base64url"), secret = randomBytes(24).toString("base64url"); const expiresAt = new Date(Date.parse(x.now) + days * 86_400_000).toISOString();
    await vr.put(x, "pay_link", linkId, { invoiceId: inv.id, secretSha256: sha(secret), expiresAt, createdBy: x.p.userId }, { patientRef: inv.patientRef, state: "ACTIVE" });
    return { id: linkId, invoiceId: inv.id, expiresAt, url: `${(d.publicBaseUrl ?? "").replace(/\/$/, "")}/app/pay.html#${encodeURIComponent(x.orgId)}/${linkId}.${secret}`, sent: false };
  });
  const revoke = op({ name: "pay-link-revoke", perm: ["dental.billing.manage"], write: true, entity: "invoice" }, async (x, i: Rec) => {
    const r = await vr.get(x.c, x.orgId, "pay_link", ident(i.linkId, "linkId"), true); return view(await vr.update(x, "pay_link", r.id, { ...r.data, revokedAt: x.now, revokedBy: x.p.userId }, { state: "REVOKED" }));
  });
  const list = op({ name: "pay-link-list", perm: ["dental.billing.view"] }, async (x, i: { invoiceId: string }) => ({ links: (await x.c.query("select * from vertical_records where org_id=$1 and kind='pay_link' and data->>'invoiceId'=$2 order by created_at desc", [x.orgId, i.invoiceId])).rows.map((r) => { const v = view(r as Rec); delete (v as Rec).secretSha256; return v; }) }));

  /** The link's invoice when the link is genuine, active, unexpired and Kiorly Pay is on for the practice; otherwise one answer for every failure. */
  async function open(orgId: string, token: string) {
    const [linkId = "", secret = ""] = token.split(".");
    if (!/^[A-Za-z0-9_.:-]{1,80}$/.test(orgId) || !/^[A-Za-z0-9_-]{8,40}$/.test(linkId) || !/^[A-Za-z0-9_-]{20,64}$/.test(secret)) throw new DomainError("LINK_INVALID", "this payment link is not valid");
    return d.db.tenant(orgId, async (c) => {
      const l = (await c.query("select state, patient_ref, data from vertical_records where org_id=$1 and kind='pay_link' and id=$2", [orgId, linkId])).rows[0];
      if (!l || l.state !== "ACTIVE" || !same(sha(secret), l.data.secretSha256) || Date.parse(l.data.expiresAt) <= Date.parse(d.now())) throw new DomainError("LINK_INVALID", "this payment link is not valid or has expired");
      if (!effectiveFlags((await c.query("select key, enabled, gate_evidence from flag_state where org_id=$1", [orgId])).rows).has("dental.kiorly_pay")) throw new DomainError("FEATURE_DISABLED", "online payment is not available for this practice");
      const inv = (await c.query("select invoice from invoices where org_id=$1 and id=$2", [orgId, l.data.invoiceId])).rows[0]?.invoice as Invoice | undefined; if (!inv) throw new DomainError("LINK_INVALID", "this payment link is not valid");
      const org = (await c.query("select name from organizations where id=$1", [orgId])).rows[0];
      return { linkId, patientRef: l.patient_ref as string, inv, practice: String(org?.name ?? orgId), expiresAt: String(l.data.expiresAt) };
    });
  }
  /** Public: what the payer sees before paying. */
  async function show(orgId: string, token: string) {
    const o = await open(orgId, token); return { practice: o.practice, invoiceNumber: o.inv.number, currency: o.inv.currency, balanceMinor: balance(o.inv), expiresAt: o.expiresAt };
  }
  /** Public: start the payment through the patient flow, as the link's patient, for that invoice only. `attemptKey` makes a retry return the first answer. */
  async function start(orgId: string, token: string, body: Rec) {
    const o = await open(orgId, token); const attempt = String(body.attemptKey ?? ""); if (!/^[A-Za-z0-9_.:~-]{8,80}$/.test(attempt)) throw new DomainError("IDEMPOTENCY_KEY_REQUIRED", "attemptKey (8 to 80 characters) is required");
    const p: Principal = { userId: `paylink:${o.linkId}`, orgId, role: "PATIENT", permissions: [], patientRef: o.patientRef };
    return kp.kpPatientStart(p, { invoiceId: o.inv.id, method: body.method, ...(body.channel !== undefined ? { channel: body.channel } : {}), ...(body.returnUrl !== undefined ? { returnUrl: body.returnUrl } : {}) }, `paylink:${o.linkId}:${attempt}`);
  }
  return { payLinkCreate: create, payLinkRevoke: revoke, payLinkList: list, payLinkShow: show, payLinkStart: start };
}
