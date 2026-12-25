// DC-10 DN-01 (W448): the Dental records upload picker runs on the shared Document Capture SDK (@kiorly/document-capture, vendored). Synthetic bytes only.
// The browser module (capture.js) is run against the real SDK installed in this repository with a fake chooser host; nothing here needs a browser or a database.
import { test } from "node:test";
import assert from "node:assert/strict";
import { createHash } from "node:crypto";
import { cpSync, mkdirSync, mkdtempSync, readFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { pathToFileURL } from "node:url";

const ROOT = join(import.meta.dirname, "..");
const JS = join(ROOT, "apps/dental-web/public/js");
const read = (p: string) => readFileSync(join(ROOT, p), "utf8");

type Host = { cameraCapture: boolean; pickFiles(req: { accept?: string; multiple: boolean }, s?: AbortSignal): Promise<File[] | null>; createObjectUrl(f: Blob): string; revokeObjectUrl(u: string): void; makeFile(b: Uint8Array, m: string): Blob };
type Picked = { ok: true; file: File } | { ok: false; cancelled: boolean; code: string | null };
type Cap = {
  KINDS: readonly string[]; LEGACY_ACCEPT: string; modeForKind(k: unknown): string; sdkEnabled(doc: { querySelector(s: string): { content?: string } | null }): boolean;
  loadSdk(): Promise<unknown>; pickAttachmentFile(req: { kind: string; locale: string; enabled: boolean; sdk: unknown }, host: Host): Promise<Picked>;
  errorText(sdk: unknown, locale: string, code: string | null): string; chooseLabel(sdk: unknown, locale: string): string; originalNotice(sdk: unknown, locale: string): string; localeFor(lang: string | undefined): string;
  createPickerState(): { kind: string; file: File | null; setKind(k: string): boolean; setFile(f: File | null): void };
};

/** capture.js imports the SDK from ../kiorly-document-capture/ (how the server and the production image serve it): copy both next to each other. */
async function capture(): Promise<{ cap: Cap; sdk: unknown }> {
  const dir = mkdtempSync(join(tmpdir(), "dn-cap-")); const js = join(dir, "js"); mkdirSync(js);
  cpSync(join(JS, "capture.js"), join(js, "capture.js"));
  cpSync(join(ROOT, "node_modules/@kiorly/document-capture/dist/esm"), join(dir, "kiorly-document-capture"), { recursive: true });
  const cap = (await import(pathToFileURL(join(js, "capture.js")).href)) as unknown as Cap;
  return { cap, sdk: await cap.loadSdk() };
}

const sha = (b: Uint8Array) => createHash("sha256").update(b).digest("hex");
const bytes = (head: number[], n: number, seed: number) => { const u = new Uint8Array(n); for (let i = 0; i < n; i++) u[i] = (i * 31 + seed) & 255; u.set(head); return u; };
const PNG = bytes([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a], 4096, 3);
const JPG = bytes([0xff, 0xd8, 0xff, 0xe0], 5000, 7);
const PDF = bytes([0x25, 0x50, 0x44, 0x46, 0x2d], 3000, 11);
const DCM = bytes([], 4400, 13);
const STL = bytes([0x73, 0x6f, 0x6c, 0x69, 0x64], 2200, 17);
const FIXTURES: [string, string, string, Uint8Array, string][] = [
  ["PHOTO", "front-tooth.png", "image/png", PNG, "CLINICAL_ORIGINAL"],
  ["XRAY_IMAGE", "bitewing-16-17.jpg", "image/jpeg", JPG, "CLINICAL_ORIGINAL"],
  ["DICOM_FILE", "pano.dcm", "application/dicom", DCM, "DICOM_ORIGINAL"],
  ["DOCUMENT", "referral.pdf", "application/pdf", PDF, "DOCUMENT_SCAN"],
  ["SCAN_3D", "arch-upper.stl", "", STL, "GENERIC_FILE_IMPORT"],
];

const fakeHost = (files: File[] | null, calls: { accept?: string; multiple: boolean }[] = []): Host => ({
  cameraCapture: false, createObjectUrl: () => "blob:synthetic", revokeObjectUrl: () => undefined, makeFile: (b, m) => new Blob([b as BlobPart], { type: m }),
  pickFiles: async (req) => { calls.push(req); return files; },
});
const file = (name: string, type: string, b: Uint8Array) => new File([b as BlobPart], name, { type, lastModified: 1_700_000_000_000 });

test("mode map: dental photographs and radiographs are clinical originals, DICOM stays DICOM, only the document kind is a paper mode, unknown is generic (no transformation)", async () => {
  const { cap } = await capture();
  assert.deepEqual([...cap.KINDS], ["PHOTO", "XRAY_IMAGE", "DICOM_FILE", "DOCUMENT", "SCAN_3D"]);
  for (const [kind, , , , mode] of FIXTURES) assert.equal(cap.modeForKind(kind), mode, kind);
  for (const k of ["", "OTHER", "toString", "__proto__", "constructor", undefined, null, 7]) assert.equal(cap.modeForKind(k), "GENERIC_FILE_IMPORT", String(k));
});

test("byte identity: every kind comes back with the exact bytes, name, type and modified time that were chosen (sha-256 equal)", async () => {
  const { cap, sdk } = await capture();
  for (const [kind, name, type, b] of FIXTURES) {
    const input = file(name, type, b);
    const r = await cap.pickAttachmentFile({ kind, locale: "en", enabled: true, sdk }, fakeHost([input]));
    assert.ok(r.ok, `${kind}: ${JSON.stringify(r)}`);
    if (!r.ok) continue;
    const out = new Uint8Array(await r.file.arrayBuffer());
    assert.equal(out.length, b.length, `${kind} length`); assert.equal(sha(out), sha(b), `${kind} sha-256`);
    assert.equal(r.file.name, name, `${kind} name`); assert.equal(r.file.lastModified, 1_700_000_000_000, `${kind} modified`);
    assert.equal(r.file.type, type === "" ? r.file.type : type, `${kind} type`);
  }
});

test("the chooser opens synchronously inside the click handler (nothing is awaited before it), one file only, and the accept list comes from the mode", async () => {
  const { cap, sdk } = await capture();
  const calls: { accept?: string; multiple: boolean }[] = [];
  const pending = cap.pickAttachmentFile({ kind: "XRAY_IMAGE", locale: "ar", enabled: true, sdk }, fakeHost([file("x.jpg", "image/jpeg", JPG)], calls));
  assert.equal(calls.length, 1, "pickFiles was already called when the call returned its promise");
  assert.equal(calls[0]!.multiple, false);
  assert.match(calls[0]!.accept ?? "", /image\/jpeg/); assert.doesNotMatch(calls[0]!.accept ?? "", /pdf/);
  await pending;
});

test("refusals use SDK codes: a PDF as a photograph, an image as a DICOM file, a 3D file as a paper document; cancel is not an error", async () => {
  const { cap, sdk } = await capture();
  const refuse = async (kind: string, f: File) => cap.pickAttachmentFile({ kind, locale: "en", enabled: true, sdk }, fakeHost([f]));
  assert.deepEqual(await refuse("PHOTO", file("a.pdf", "application/pdf", PDF)), { ok: false, cancelled: false, code: "MIME_NOT_ALLOWED" });
  assert.deepEqual(await refuse("DICOM_FILE", file("a.png", "image/png", PNG)), { ok: false, cancelled: false, code: "MIME_NOT_ALLOWED" });
  assert.deepEqual(await refuse("DOCUMENT", file("a.stl", "", STL)), { ok: false, cancelled: false, code: "MIME_NOT_ALLOWED" });
  assert.deepEqual(await cap.pickAttachmentFile({ kind: "PHOTO", locale: "en", enabled: true, sdk }, fakeHost(null)), { ok: false, cancelled: true, code: null });
  assert.deepEqual(await cap.pickAttachmentFile({ kind: "PHOTO", locale: "en", enabled: true, sdk }, fakeHost([])), { ok: false, cancelled: true, code: null });
});

test("kill switch: the meta tag turns the SDK off, the default is ON, and off is exactly the previous chooser (old accept list, file untouched, no mode policy)", async () => {
  const { cap, sdk } = await capture();
  const meta = (content?: string) => ({ querySelector: (s: string) => (s.includes("kiorly-document-capture") && content !== undefined ? { content } : null) });
  assert.equal(cap.sdkEnabled(meta()), true); assert.equal(cap.sdkEnabled(meta("on")), true); assert.equal(cap.sdkEnabled(meta("")), true);
  assert.equal(cap.sdkEnabled(meta("off")), false);
  const calls: { accept?: string; multiple: boolean }[] = [];
  const input = file("pano.dcm", "", DCM);
  const r = await cap.pickAttachmentFile({ kind: "PHOTO", locale: "en", enabled: false, sdk }, fakeHost([input], calls));
  assert.deepEqual(calls, [{ accept: cap.LEGACY_ACCEPT, multiple: false }]);
  assert.equal(cap.LEGACY_ACCEPT, "image/jpeg,image/png,image/webp,application/pdf,.dcm,.stl");
  assert.ok(r.ok && r.file === input, "the very same File, no SDK in between");
});

test("changing the kind clears the chosen file (it was checked against the previous kind's mode); same kind keeps it", async () => {
  const { cap } = await capture();
  const s = cap.createPickerState();
  assert.equal(s.kind, "XRAY_IMAGE");
  const f = file("a.jpg", "image/jpeg", JPG); s.setFile(f);
  assert.equal(s.setKind("XRAY_IMAGE"), false); assert.equal(s.file, f);
  assert.equal(s.setKind("DOCUMENT"), true); assert.equal(s.file, null); assert.equal(s.kind, "DOCUMENT");
});

test("text comes from the SDK strings in all four languages (ar, en, fr, es): button, clinical-original notice and every refusal code; unknown codes fall back to the generic error", async () => {
  const { cap, sdk } = await capture();
  assert.equal(cap.localeFor("ar"), "ar"); assert.equal(cap.localeFor("fr"), "fr"); assert.equal(cap.localeFor("es"), "es"); assert.equal(cap.localeFor("en"), "en"); assert.equal(cap.localeFor("de"), "en"); assert.equal(cap.localeFor(undefined), "en");
  const seen = new Set<string>();
  for (const l of ["ar", "en", "fr", "es"]) {
    for (const t of [cap.chooseLabel(sdk, l), cap.originalNotice(sdk, l), cap.errorText(sdk, l, "MIME_NOT_ALLOWED"), cap.errorText(sdk, l, "FILE_TOO_LARGE"), cap.errorText(sdk, l, "TRANSFORMATION_FORBIDDEN")]) { assert.ok(t.trim().length > 0, `${l} empty`); seen.add(`${l}:${t}`); }
    assert.equal(cap.errorText(sdk, l, "NOT_A_REAL_CODE"), cap.errorText(sdk, l, "INTERNAL")); assert.equal(cap.errorText(sdk, l, null), cap.errorText(sdk, l, "INTERNAL"));
  }
  assert.equal(seen.size, 20, "the four languages are four different texts for each of the five strings");
  assert.match(cap.chooseLabel(sdk, "ar"), /[\u0600-\u06FF]/);
});

test("the SDK never transforms: capture.js has no canvas, resize, recompress or console output, and the records view logs no file names", () => {
  const cap = read("apps/dental-web/public/js/capture.js"), rec = read("apps/dental-web/public/js/views/records.js");
  const dialog = /const upload = async \(\) => \{([\s\S]*?)\n  \};/.exec(rec)?.[1] ?? ""; assert.ok(dialog.length > 200, "upload dialog source found");
  assert.doesNotMatch(rec, /\bconsole\./, "records.js: no console output (A-09)");
  // records.js also holds the consent signature canvas, which is not a file: the pixel guard covers the upload dialog and capture.js
  for (const [n, src] of [["capture.js", cap], ["upload dialog", dialog]] as const) {
    assert.doesNotMatch(src, /\bconsole\./, `${n}: no console output (A-09)`);
    assert.doesNotMatch(src, /toBlob|createImageBitmap|getContext\(|OffscreenCanvas|toDataURL|<canvas|createElement\(["']canvas/, `${n}: no pixel work`);
  }
});

test("records.js upload dialog: the SDK button replaces the raw file input (the native input remains only as the kill-switch and load-failure fallback); direction-neutral markup", () => {
  const rec = read("apps/dental-web/public/js/views/records.js");
  assert.match(rec, /from "\.\.\/capture\.js"/); assert.match(rec, /modeForKind|pickAttachmentFile/);
  const up = /const upload = async \(\) => \{([\s\S]*?)\n  \};/.exec(rec)?.[1] ?? ""; assert.ok(up.length > 200, "upload dialog source found");
  assert.equal((up.match(/type: "file"/g) ?? []).length, 1, "exactly one raw file input: the fallback");
  assert.match(up, /LEGACY_ACCEPT/); assert.match(up, /pickAttachmentFile\(/); assert.match(up, /setKind\(/);
  assert.doesNotMatch(up, /margin-left|margin-right|padding-left|padding-right|text-align:\s*(left|right)|float:\s*(left|right)|style:\s*"[^"]*(left|right)/, "A-01: logical, direction-neutral layout");
  assert.match(up, /aria-live/, "the chosen file is announced");
  assert.match(rec, /file\.size > 6 \* 1048576/, "the 6 MB client cap is unchanged");
});

test("server: the SDK is served from the installed package (esm only, js only, no react entry, no traversal); the page gets the SDK-on default", async () => {
  const { buildServer } = await import("../apps/dental-api/src/http.ts");
  const stub = (): unknown => new Proxy(function () { /* inert */ }, { get: () => stub() });
  const srv = buildServer(stub() as never, {} as never, { staff: { config: async () => ({ passport: { enabled: false }, devLogin: false }) } as never });
  await new Promise<void>((r) => srv.listen(0, "127.0.0.1", r));
  try {
    const base = `http://127.0.0.1:${(srv.address() as { port: number }).port}`;
    for (const ok of ["/app/kiorly-document-capture/index.js", "/app/kiorly-document-capture/web/index.js", "/app/kiorly-document-capture/web/web-adapter.js"]) {
      const r = await fetch(`${base}${ok}`); assert.equal(r.status, 200, ok); assert.match(r.headers.get("content-type")!, /javascript/); assert.equal(r.headers.get("x-content-type-options"), "nosniff");
    }
    for (const bad of ["/app/kiorly-document-capture/react/index.js", "/app/kiorly-document-capture/web/index.js.map", "/app/kiorly-document-capture/package.json", "/app/kiorly-document-capture/..%2f..%2fpackage.json", "/app/kiorly-document-capture/evil.js"]) assert.equal((await fetch(`${base}${bad}`)).status, 404, bad);
    const page = await (await fetch(`${base}/app/index.html`)).text(); assert.match(page, /<meta name="kiorly-document-capture" content="on">/);
  } finally { srv.close(); }
});

test("the production web image carries the SDK ESM at /app/kiorly-document-capture/ (no react entry) and the kill switch build argument defaults ON", () => {
  const d = read("apps/dental-web/Dockerfile");
  assert.match(d, /COPY --from=shared \/capture \/usr\/share\/nginx\/html\/app\/kiorly-document-capture/);
  assert.match(d, /@kiorly\/document-capture\/dist\/esm/);
  assert.match(d, /ARG DOCUMENT_CAPTURE_SDK="on"/);
  assert.match(d, /kiorly-document-capture/);
});

test("the vendored tarball is the exact published one (name, version, sha-256 as in the workspace allowlist) and the API pins it", () => {
  const SHA = "5bd035c13e67fbe990614e3fd41db8ecb0bc0288dc7e0b45548f31caf78d787c";
  const tgz = readFileSync(join(ROOT, "vendor/kiorly-document-capture-0.3.1.tgz"));
  assert.equal(createHash("sha256").update(tgz).digest("hex"), SHA);
  assert.match(read("vendor/kiorly-document-capture-0.3.1.tgz.sha256"), new RegExp(`^${SHA}  kiorly-document-capture-0\\.3\\.1\\.tgz`));
  assert.equal(JSON.parse(read("apps/dental-api/package.json")).dependencies["@kiorly/document-capture"], "file:../../vendor/kiorly-document-capture-0.3.1.tgz");
  assert.equal(JSON.parse(read("node_modules/@kiorly/document-capture/package.json")).version, "0.3.1");
});
