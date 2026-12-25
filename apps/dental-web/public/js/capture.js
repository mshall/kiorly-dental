// DC-10 DN-01: the records upload picker on the shared Document Capture SDK (@kiorly/document-capture, vendored; served at /app/kiorly-document-capture/ from the
// installed package, never copied). The SDK web adapter opens the chooser and hands the bytes through its temp store without reading names or changing a byte;
// this module keeps the original name, type and modified time and rebuilds each File from the untouched store bytes. Nothing here resizes, recompresses, crops or
// converts: dental photographs, radiographs, DICOM and 3D scans are clinical originals, and even the paper-document kind goes back as picked.

/** The attachment kinds of the upload dialog, in dialog order (packages/dental-domain `ATTACHMENT_KINDS`). */
export const KINDS = Object.freeze(["PHOTO", "XRAY_IMAGE", "DICOM_FILE", "DOCUMENT", "SCAN_3D"]);

/**
 * Capture mode of each attachment kind. Photographs and radiographs: CLINICAL_ORIGINAL (kept exactly as captured, images only); DICOM: DICOM_ORIGINAL; the
 * paper document kind: DOCUMENT_SCAN; 3D scans (STL): GENERIC_FILE_IMPORT, because CALIBRATED_3D_CAPTURE refuses file import. Anything else is generic: no
 * transformation of any kind (ambiguous = original). The server stays the type authority.
 */
const MODE_BY_KIND = Object.freeze({ PHOTO: "CLINICAL_ORIGINAL", XRAY_IMAGE: "CLINICAL_ORIGINAL", DICOM_FILE: "DICOM_ORIGINAL", DOCUMENT: "DOCUMENT_SCAN", SCAN_3D: "GENERIC_FILE_IMPORT" });
export const modeForKind = (kind) => (typeof kind === "string" && Object.hasOwn(MODE_BY_KIND, kind) ? MODE_BY_KIND[kind] : "GENERIC_FILE_IMPORT");

/** The accept list of the picker before the SDK (also the kill-switch and load-failure path). */
export const LEGACY_ACCEPT = "image/jpeg,image/png,image/webp,application/pdf,.dcm,.stl";

/** Kill switch: `<meta name="kiorly-document-capture" content="off">` (written by the web image build argument) restores the previous picker. Default ON. */
export const sdkEnabled = (doc) => doc.querySelector('meta[name="kiorly-document-capture"]')?.content !== "off";

/** Loads the SDK ESM (the two entries the web adapter needs). Call it when the dialog opens: the chooser itself must open inside the click, with nothing awaited first. */
export async function loadSdk() {
  const [core, web] = await Promise.all([import("../kiorly-document-capture/index.js"), import("../kiorly-document-capture/web/index.js")]);
  return { core, web };
}

/** App language (`ar`, `en`, `fr`, `es`) to an SDK locale; anything else reads English. */
export const localeFor = (lang) => (lang === "ar" || lang === "fr" || lang === "es" ? lang : "en");

const text = (sdk, locale, key) => sdk.core.CAPTURE_STRINGS[locale]?.[key] ?? sdk.core.CAPTURE_STRINGS.en[key];
export const chooseLabel = (sdk, locale) => text(sdk, locale, "documentCapture.import");
export const originalNotice = (sdk, locale) => text(sdk, locale, "documentCapture.clinicalOriginalNotice");
export function errorText(sdk, locale, code) {
  const key = `documentCapture.error.${code ?? "INTERNAL"}`;
  return sdk.core.CAPTURE_STRINGS[locale]?.[key] ?? sdk.core.CAPTURE_STRINGS[locale]?.["documentCapture.error.INTERNAL"] ?? sdk.core.CAPTURE_STRINGS.en["documentCapture.error.INTERNAL"];
}

/** The real chooser host. No camera: this dialog imports files only. */
export const browserHost = (sdk) => sdk.web.createDomWebHost({ document, URL, Blob, cameraCapture: false });

/** Picker state of the dialog: the chosen file belongs to the kind it was checked against, so a different kind clears it. */
export function createPickerState() {
  return {
    kind: "XRAY_IMAGE", file: null,
    setKind(k) { if (k === this.kind) return false; this.kind = k; const had = this.file !== null; this.file = null; return had; },
    setFile(f) { this.file = f; },
  };
}

/**
 * Opens the chooser (call it directly from the click handler: nothing is awaited before it opens) and returns the one chosen file, byte for byte.
 * Never throws: `{ ok: false, cancelled, code }` carries an SDK error code for `errorText`. `enabled: false` is the kill-switch path (the previous picker).
 */
export function pickAttachmentFile({ kind, enabled, sdk }, host = browserHost(sdk)) {
  if (!enabled) return legacyPick(host);
  const picked = [];
  const recording = { ...host, pickFiles: async (req, signal) => { const files = await host.pickFiles(req, signal); if (files) picked.push(...files); return files; } };
  const cap = sdk.web.createWebCapture({ host: recording, random: { bytes: (n) => crypto.getRandomValues(new Uint8Array(n)) } });
  const requestId = crypto.randomUUID();
  const run = cap.adapter.importFiles({ requestId, mode: modeForKind(kind), maxPages: 1, allowGalleryImport: true, locale: "en" });
  return (async () => {
    try {
      const outcome = await run;
      if (outcome.status === "CANCELLED") return { ok: false, cancelled: true, code: null };
      if (outcome.status === "FAILED") return { ok: false, cancelled: outcome.error.code === "CANCELLED_BY_USER", code: outcome.error.code };
      const page = outcome.pages[0], src = picked[0];
      const data = await cap.store.read(page.file, 0, page.byteSize);
      return { ok: true, file: new File([data], src?.name || "upload", { type: src?.type || page.mime, lastModified: src?.lastModified ?? Date.now() }) };
    } catch (e) {
      return { ok: false, cancelled: false, code: typeof e?.code === "string" ? e.code : "INTERNAL" };
    } finally {
      await cap.adapter.release(requestId);
    }
  })();
}

async function legacyPick(host) {
  try {
    const files = await host.pickFiles({ accept: LEGACY_ACCEPT, multiple: false });
    return files && files.length ? { ok: true, file: files[0] } : { ok: false, cancelled: true, code: null };
  } catch { return { ok: false, cancelled: false, code: "INTERNAL" }; }
}
