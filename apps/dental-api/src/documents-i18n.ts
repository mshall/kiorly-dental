/**
 * French (vous) and Spanish (usted) wording of the invoice and treatment-estimate PDFs, programme KIORLY_I18N_FR_ES (Wave 2). Review status: MACHINE_DRAFT.
 * Every label on these documents is financial, so all of it is NEEDS_NATIVE_REVIEW and HELD: while DOC_LABELS_APPROVED is false, a French or Spanish document
 * is drawn with the English labels (fail closed to the approved source text, never a partly translated page). The language the person asked for is still
 * stored with the document. Amounts are integer minor units, identical in every language.
 */
export type DocLabels = { invoice: string; estimate: string; patient: string; number: string; date: string; item: string; qty: string; unit: string; total: string; discount: string; paid: string; writtenOff: string; balance: string; grand: string; phase: string; sessions: string; incomplete: string; code: string; verify: string; seal: string; notice: string; estNotice: string };

export const DOC_LABELS_APPROVED: { fr: boolean; es: boolean } = { fr: false, es: false };

export const DOC_FR: DocLabels = {
  invoice: "Facture", estimate: "Devis de traitement", patient: "Patient", number: "Numéro", date: "Date", item: "Élément", qty: "Qté", unit: "Prix unitaire", total: "Total", discount: "Remise",
  paid: "Payé", writtenOff: "Passé en perte", balance: "Solde dû", grand: "Total", phase: "Phase", sessions: "Séances", incomplete: "Certains prix ne sont pas encore définis : le total n'est pas définitif.", code: "Code de vérification", verify: "Vérifier sur", seal: "Empreinte du document",
  notice: "Émis par le cabinet via Kiorly Dental. Prix dans la devise du cabinet.", estNotice: "Une estimation, pas une facture. Valable jusqu'à ce que le plan ou les prix changent.",
};
export const DOC_ES: DocLabels = {
  invoice: "Factura", estimate: "Presupuesto de tratamiento", patient: "Paciente", number: "Número", date: "Fecha", item: "Concepto", qty: "Cant.", unit: "Precio unitario", total: "Total", discount: "Descuento",
  paid: "Pagado", writtenOff: "Cancelado contablemente", balance: "Saldo pendiente", grand: "Total", phase: "Fase", sessions: "Sesiones", incomplete: "Algunos precios aún no están definidos: el total no es definitivo.", code: "Código de verificación", verify: "Verificar en", seal: "Huella del documento",
  notice: "Emitido por la consulta a través de Kiorly Dental. Precios en la moneda de la consulta.", estNotice: "Una estimación, no una factura. Válida hasta que cambien el plan o los precios.",
};

/** The labels a document is drawn with: French and Spanish only once approved, otherwise the English source. */
export function docLabels(lang: "ar" | "en" | "fr" | "es", base: { readonly en: DocLabels; readonly ar: DocLabels }): DocLabels {
  if (lang === "ar") return base.ar;
  if (lang === "fr" && DOC_LABELS_APPROVED.fr) return DOC_FR;
  if (lang === "es" && DOC_LABELS_APPROVED.es) return DOC_ES;
  return base.en;
}
/** Text direction and the language of the names drawn: only Arabic is right to left; held French and Spanish documents are drawn in English. */
export const docDir = (lang: "ar" | "en" | "fr" | "es"): "rtl" | "ltr" => (lang === "ar" ? "rtl" : "ltr");
