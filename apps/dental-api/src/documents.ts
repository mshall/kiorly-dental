import { randomBytes } from "node:crypto";
import { pdfDocument } from "@kiorly/engines";
import { docLabels, docDir } from "./documents-i18n.ts";
import { DomainError } from "@kiorly/vertical-framework";
import { balance, invoiceTotal, lineTotal, paidNet, procedure, writtenOff } from "@kiorly/dental-domain";
import type { Invoice, PriceList, TreatmentPlan } from "@kiorly/dental-domain";
import { ident, oneOf, row } from "./core.ts";
import { localDate } from "./clinic-time.ts";
import type { Ctx, Deps, Op, Rec } from "./core.ts";
import type { Db } from "./db.ts";
import { vr } from "./vrecords.ts";
import { planView } from "./vertical.ts";

/**
 * S17 on the shared engine (@kiorly/engines pdfDocument): invoices and treatment estimates as real PDFs in Arabic (shaped, right to left) or English, sealed
 * with a verification code and its QR. Issuing records the document's content hash under the code; the public check answers only whether the code is genuine,
 * the document type, the issue time and the hash (no patient data). The PDF is rendered again from the stored content on each download, so it never changes.
 * Needs the deployment's TrueType font (KD_PDF_FONT_PATH: a licensed or OFL Arabic font, a human/infrastructure step); without it a download is refused
 * (PDF_FONT_REQUIRED), and a character the font cannot draw is refused too, never drawn as an empty box.
 */
type Lang = "ar" | "en" | "fr" | "es";
const L = {
  en: { invoice: "Invoice", estimate: "Treatment estimate", patient: "Patient", number: "Number", date: "Date", item: "Item", qty: "Qty", unit: "Unit price", total: "Total", discount: "Discount",
    paid: "Paid", writtenOff: "Written off", balance: "Balance due", grand: "Total", phase: "Phase", sessions: "Sessions", incomplete: "Some prices are not set yet: the total is not final.", code: "Verification code", verify: "Verify at", seal: "Document hash",
    notice: "Issued by the practice through Kiorly Dental. Prices in the practice's currency.", estNotice: "An estimate, not a bill. Valid until the plan or the prices change." },
  ar: { invoice: "فاتورة", estimate: "تقدير تكلفة العلاج", patient: "المريض", number: "الرقم", date: "التاريخ", item: "البند", qty: "الكمية", unit: "سعر الوحدة", total: "الإجمالي", discount: "الخصم",
    paid: "المدفوع", writtenOff: "المشطوب", balance: "المتبقي", grand: "الإجمالي", phase: "المرحلة", sessions: "الجلسات", incomplete: "بعض الأسعار غير محددة بعد: الإجمالي غير نهائي.", code: "رمز التحقق", verify: "تحقق عبر", seal: "بصمة المستند",
    notice: "صادرة من العيادة عبر كيورلي لطب الأسنان. الأسعار بعملة العيادة.", estNotice: "هذا تقدير وليس فاتورة. صالح حتى تتغير الخطة أو الأسعار." },
} as const;
const money = (minor: number | null, cur: string) => (minor === null ? "—" : `${(minor / 100).toFixed(2)} ${cur}`);
const CODE_ALPHABET = "ABCDEFGHJKMNPQRSTUVWXYZ23456789";
const newCode = () => [...randomBytes(10)].map((b) => CODE_ALPHABET[b % CODE_ALPHABET.length]).join("");

async function practiceName(x: Ctx): Promise<string> { return String(x.org.name ?? x.orgId); }
async function patientName(x: Ctx, ref: string): Promise<string> { return String((await x.c.query("select profile->>'fullName' n from patients where org_id=$1 and patient_ref=$2", [x.orgId, ref])).rows[0]?.n ?? ref); }

function invoiceSpec(inv: Invoice, practice: string, patient: string, lang: Lang, at: string, tz: string): pdfDocument.DocumentSpec {
  const t = docLabels(lang, L); const label = (code: string) => (lang === "ar" ? procedure(code)?.nameAr : procedure(code)?.nameEn) ?? code;
  return { direction: docDir(lang), title: t.invoice, createdAt: at, pageSize: "A4", blocks: [
    { kind: "title", text: `${practice} · ${t.invoice}` },
    { kind: "fields", rows: [[t.number, inv.number], [t.date, localDate(inv.issuedAt ?? at, tz)], [t.patient, patient]] },
    { kind: "table", columns: [t.item, t.qty, t.unit, t.discount, t.total], align: ["start", "end", "end", "end", "end"],
      rows: inv.lines.map((l) => [label(l.code), String(l.qty), money(l.unitMinor, inv.currency), money(l.discountMinor, inv.currency), money(lineTotal(l), inv.currency)]) },
    { kind: "fields", rows: [[t.grand, money(invoiceTotal(inv), inv.currency)], [t.paid, money(paidNet(inv), inv.currency)], ...(writtenOff(inv) > 0 ? [[t.writtenOff, money(writtenOff(inv), inv.currency)] as [string, string]] : []), [t.balance, money(balance(inv), inv.currency)]] },
    { kind: "rule" }, { kind: "paragraph", text: t.notice, size: 8 },
  ] };
}
function estimateSpec(plan: TreatmentPlan, prices: PriceList, practice: string, patient: string, lang: Lang, at: string, tz: string): pdfDocument.DocumentSpec {
  const t = docLabels(lang, L); const v = planView(plan, prices, null);
  return { direction: docDir(lang), title: t.estimate, createdAt: at, pageSize: "A4", blocks: [
    { kind: "title", text: `${practice} · ${t.estimate}` },
    { kind: "fields", rows: [[t.number, `${plan.id} v${plan.version}`], [t.date, localDate(at, tz)], [t.patient, patient]] },
    ...v.phases.flatMap((ph): pdfDocument.Block[] => [{ kind: "heading", text: `${t.phase} ${ph.phase}` }, { kind: "table", columns: [t.item, t.sessions], align: ["start", "end"], rows: ph.items.map((i) => [lang === "ar" ? i.labelAr : i.label, String(i.sessionsPlanned)]) }]),
    { kind: "table", columns: [t.item, t.unit], align: ["start", "end"], rows: v.estimate.lines.map((l) => [lang === "ar" ? l.labelAr : l.label, money(l.unitMinor, v.estimate.currency)]) },
    { kind: "fields", rows: [[t.grand, money(v.estimate.totalMinor, v.estimate.currency)]] },
    ...(v.estimate.totalMinor === null ? [{ kind: "paragraph" as const, text: t.incomplete }] : []),
    { kind: "rule" }, { kind: "paragraph", text: t.estNotice, size: 8 },
  ] };
}

export function documentsApi(d: Deps, op: Op) {
  /** Issue: builds the document, records its hash under a new verification code, returns the code and hash (the bytes come from GET .../pdf). */
  const issue = op({ name: "document-issue", perm: ["dental.billing.view", "dental.plan", "dental.front_desk"], write: true, entity: "document" }, async (x, i: Rec) => {
    const kind = oneOf(i.kind, "kind", ["INVOICE", "PLAN_ESTIMATE"]); const lang = oneOf(i.language ?? "ar", "language", ["ar", "en", "fr", "es"]) as Lang; const entityId = ident(i.entityId, "entityId");
    if (kind === "INVOICE" && !x.p.permissions.includes("dental.billing.view")) throw new DomainError("FORBIDDEN", "missing dental.billing.view");
    let spec: pdfDocument.DocumentSpec; let patientRef: string;
    if (kind === "INVOICE") { const inv = (await row(x.c, "invoices", x.orgId, entityId)).invoice as Invoice; if (inv.status !== "ISSUED") throw new DomainError("INVALID_TRANSITION", "only an issued invoice is printed"); patientRef = inv.patientRef; spec = invoiceSpec(inv, await practiceName(x), await patientName(x, inv.patientRef), lang, x.now, (await x.cfg()).timezone); }
    else { const plan = (await row(x.c, "plans", x.orgId, entityId)).plan as TreatmentPlan; patientRef = plan.patientRef;
      const prices = ((await x.c.query("select value from config where org_id=$1 and key='price_list' order by version desc limit 1", [x.orgId])).rows[0]?.value ?? { currency: "EGP", pricesMinor: {} }) as PriceList;
      spec = estimateSpec(plan, prices, await practiceName(x), await patientName(x, plan.patientRef), lang, x.now, (await x.cfg()).timezone); }
    const code = newCode(); const sha256 = pdfDocument.documentHash(spec);
    await vr.put(x, "document", code, { kind, entityId, language: lang, sha256, issuedAt: x.now, spec }, { patientRef, state: "ISSUED" });
    return { id: code, verificationCode: code, sha256, kind, issuedAt: x.now };
  });
  const verifyUrl = (orgId: string, code: string) => `${(d.publicBaseUrl ?? "").replace(/\/$/, "")}/v1/public/documents/${encodeURIComponent(orgId)}/${code}`;
  /** Download: the stored content rendered with the deployment's font and the engine seal (verification code and QR). */
  const pdf = op({ name: "document-pdf", perm: ["dental.billing.view", "dental.plan", "dental.front_desk"], audit: true, entity: "document" }, async (x, i: { code: string }) => {
    const r = await vr.get(x.c, x.orgId, "document", i.code); const t = docLabels(r.data.language as Lang, L);
    if (r.data.kind === "INVOICE" && !x.p.permissions.includes("dental.billing.view")) throw new DomainError("FORBIDDEN", "missing dental.billing.view");
    if (!d.pdfFont) throw new DomainError("PDF_FONT_REQUIRED", "no PDF font is configured for this deployment (KD_PDF_FONT_PATH)");
    try { return { filename: `${r.data.kind === "INVOICE" ? "invoice" : "estimate"}-${r.data.entityId}.pdf`, bytes: pdfDocument.renderPdf(r.data.spec, d.pdfFont, { seal: { verificationCode: i.code, verifyUrl: verifyUrl(x.orgId, i.code), labels: { code: t.code, verify: t.verify, seal: t.seal } }, documentId: i.code }) }; }
    catch (e) { if ((e as { code?: string }).code === "FONT_MISSING_GLYPHS") throw new DomainError("PDF_FONT_REQUIRED", "the configured font cannot draw every character of this document"); throw e; }
  });
  return { docIssue: issue, docPdf: pdf };
}

/** Public verification (no sign-in): genuine or not, the type, when it was issued and the content hash. No patient data, no amounts. */
export async function verifyDocument(db: Db, orgId: string, code: string): Promise<{ valid: boolean; kind?: string; issuedAt?: string; sha256?: string }> {
  if (!/^[A-Za-z0-9_.:-]{1,80}$/.test(orgId) || !/^[A-Z0-9]{6,20}$/.test(code)) return { valid: false };
  const r = await db.tenant(orgId, async (c) => (await c.query("select data from vertical_records where org_id=$1 and kind='document' and id=$2", [orgId, code])).rows[0]).catch(() => undefined);
  return r ? { valid: true, kind: r.data.kind, issuedAt: r.data.issuedAt, sha256: r.data.sha256 } : { valid: false };
}
