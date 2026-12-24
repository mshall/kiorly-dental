// QR for the branded portal and print sheets: byte mode, error correction level M, versions 1 to 10 (up to 213 bytes). The symbol comes from `@kiorly/barcode`
// (`compat: "dental"`, the mask rule of the former in-repo encoder), pinned byte for byte by test/qr-golden.test.ts. This module keeps its own size limit and its
// own SVG writer, so the public page still needs no script and no third-party code at runtime. Verified in test/passport-portal.core.test.ts.
import { createRequire } from "node:module";
import type { encodeQr as EncodeQr } from "@kiorly/barcode/qr";

// The API runs as native ES modules; `@kiorly/barcode` 0.2.0 ships its ESM build with extensionless relative imports that Node cannot resolve, so the
// CommonJS build is loaded explicitly (same code, same output). Types still come from the package.
const { encodeQr } = createRequire(import.meta.url)("@kiorly/barcode/qr") as { encodeQr: typeof EncodeQr };

export const QR_MAX_BYTES = 213;

/** The module matrix (true = dark) for a text, or null if it does not fit versions 1 to 10 at level M. */
export function qrMatrix(text: string): boolean[][] | null {
  if (new TextEncoder().encode(text).length > QR_MAX_BYTES) return null;
  return encodeQr(text, { ecc: "M", compat: "dental" }).modules.map((row) => [...row]);
}

/** Print-ready SVG: black on white, a four-module quiet zone, crisp edges, scalable to any print size. */
export function qrSvg(text: string, label = "QR code"): string | null {
  const m = qrMatrix(text); if (!m) return null; const n = m.length; const q = 4; const d: string[] = [];
  for (let y = 0; y < n; y++) { let x = 0; while (x < n) { if (!m[y]![x]) { x++; continue; } let e = x; while (e < n && m[y]![e]) e++; d.push(`M${x + q} ${y + q}h${e - x}v1h${-(e - x)}z`); x = e; } }
  const t = n + q * 2; const esc = label.replace(/[&<>"']/g, (c) => `&#${c.charCodeAt(0)};`);
  return `<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 ${t} ${t}" width="240" height="240" role="img" aria-label="${esc}" shape-rendering="crispEdges"><rect width="${t}" height="${t}" fill="#fff"/><path d="${d.join("")}" fill="#000"/></svg>`;
}
