import { h, toast } from "./ui.js";
import { post, api } from "./api.js";
import { t, lang } from "./i18n.js";

/** S17: issue a sealed document (invoice or treatment estimate) in the interface language and download its PDF. */
export async function downloadPdf(kind, entityId) {
  try {
    const d = await post("/v1/documents", { kind, entityId, language: lang() === "ar" ? "ar" : "en" });
    const res = await api("GET", `/v1/documents/${d.verificationCode}/pdf`, undefined, { raw: true });
    const a = h("a", { href: URL.createObjectURL(await res.blob()), download: `${kind === "INVOICE" ? "invoice" : "estimate"}-${entityId}.pdf` }); document.body.append(a); a.click(); a.remove();
    toast(`${t("pdf.code")}: ${d.verificationCode}`, "ok");
  } catch (e) { toast(e.friendly ?? String(e), "bad"); }
}
