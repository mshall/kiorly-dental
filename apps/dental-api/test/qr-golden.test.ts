import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { dirname, join } from "node:path";
import { fileURLToPath } from "node:url";
import { test } from "node:test";
import { QR_MAX_BYTES, qrMatrix, qrSvg } from "../src/qr.ts";
import { dentalPayloads, sha256 } from "./qr-golden-payloads.ts";

/**
 * W392 golden symbol test. `fixtures/qr-golden.json` holds SHA-256 hashes of the module matrix and the SVG produced by the OLD in-repo encoder,
 * generated BEFORE the swap to `@kiorly/barcode` (`compat: "dental"`). After the swap the product code must give the same result (matrix, SVG, null).
 */
const golden = JSON.parse(readFileSync(join(dirname(fileURLToPath(import.meta.url)), "fixtures", "qr-golden.json"), "utf8")) as { matrix: (string | null)[]; svg: (string | null)[]; svgLabel: string };
const payloads = dentalPayloads();
const text = (g: boolean[][] | null): string | null => (g ? sha256(g.map((r) => r.map((v) => (v ? "1" : "0")).join("")).join("\n")) : null);

test("QR golden: corpus size is pinned", () => {
  assert.equal(payloads.length, golden.matrix.length);
  assert.equal(payloads.length, golden.svg.length);
  assert.ok(payloads.length >= 300);
});
test("QR golden: qrMatrix equals the pre-swap encoder for every payload (null past the limit)", () => {
  for (let i = 0; i < payloads.length; i += 1) assert.equal(text(qrMatrix(payloads[i]!)), golden.matrix[i], `matrix #${i} len ${Buffer.byteLength(payloads[i]!)}`);
});
test("QR golden: qrSvg equals the pre-swap SVG for every payload", () => {
  for (let i = 0; i < payloads.length; i += 1) { const s = qrSvg(payloads[i]!); assert.equal(s === null ? null : sha256(s), golden.svg[i], `svg #${i}`); }
  assert.equal(sha256(qrSvg("https://dental.example/p/a", `QR "x" <&>`)!), golden.svgLabel);
});
test("QR golden: the product size limit stays", () => {
  assert.equal(QR_MAX_BYTES, 213);
  assert.ok(qrMatrix("x".repeat(213)) !== null);
  assert.equal(qrMatrix("x".repeat(214)), null);
});
