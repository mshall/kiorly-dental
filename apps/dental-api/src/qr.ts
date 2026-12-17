// Minimal QR Code encoder (ISO/IEC 18004), byte mode, error correction level M, versions 1 to 10 (up to 213 bytes). No dependency: the branded portal prints its own
// QR as an SVG so the public page needs no script and no third-party code. Verified in test/qr.test.ts against an independent decoder (jsQR, test-time only when present).
const EC_M: Record<number, [ecPerBlock: number, g1: number, g1Len: number, g2: number, g2Len: number]> = {
  1: [10, 1, 16, 0, 0], 2: [16, 1, 28, 0, 0], 3: [26, 1, 44, 0, 0], 4: [18, 2, 32, 0, 0], 5: [24, 2, 43, 0, 0], 6: [16, 4, 27, 0, 0], 7: [18, 4, 31, 0, 0],
  8: [22, 2, 38, 2, 39], 9: [22, 3, 36, 2, 37], 10: [26, 4, 43, 1, 44],
};
const ALIGN: Record<number, number[]> = { 1: [], 2: [6, 18], 3: [6, 22], 4: [6, 26], 5: [6, 30], 6: [6, 34], 7: [6, 22, 38], 8: [6, 24, 42], 9: [6, 26, 46], 10: [6, 28, 50] };
const dataCapacity = (v: number): number => { const [, a, al, b, bl] = EC_M[v]!; return a * al + b * bl; };
export const QR_MAX_BYTES = 213;

const gfMul = (a: number, b: number): number => { let r = 0; for (let i = 7; i >= 0; i--) { r = (r << 1) ^ ((r >>> 7) * 0x11d); r ^= ((b >>> i) & 1) * a; } return r & 0xff; };
function rsGenerator(deg: number): number[] { const p = new Array<number>(deg).fill(0); p[deg - 1] = 1; let root = 1; for (let i = 0; i < deg; i++) { for (let j = 0; j < deg; j++) { p[j] = gfMul(p[j]!, root); if (j + 1 < deg) p[j]! ^= p[j + 1]!; } root = gfMul(root, 2); } return p; }
function rsRemainder(data: number[], gen: number[]): number[] { const r = new Array<number>(gen.length).fill(0); for (const b of data) { const f = b ^ r.shift()!; r.push(0); gen.forEach((c, i) => { r[i]! ^= gfMul(c, f); }); } return r; }

function codewordsFor(bytes: Uint8Array, version: number): number[] {
  const bits: number[] = []; const put = (v: number, n: number) => { for (let i = n - 1; i >= 0; i--) bits.push((v >>> i) & 1); };
  put(0b0100, 4); put(bytes.length, version <= 9 ? 8 : 16); for (const b of bytes) put(b, 8);
  const cap = dataCapacity(version) * 8; put(0, Math.min(4, cap - bits.length)); while (bits.length % 8) bits.push(0);
  const data: number[] = []; for (let i = 0; i < bits.length; i += 8) data.push(parseInt(bits.slice(i, i + 8).join(""), 2));
  for (let pad = 0xec; data.length < dataCapacity(version); pad ^= 0xec ^ 0x11) data.push(pad);
  const [ec, a, al, b, bl] = EC_M[version]!; const gen = rsGenerator(ec); const blocks: { d: number[]; e: number[] }[] = []; let k = 0;
  for (let i = 0; i < a + b; i++) { const len = i < a ? al : bl; const d = data.slice(k, k + len); k += len; blocks.push({ d, e: rsRemainder(d, gen) }); }
  const out: number[] = []; const maxLen = Math.max(al, bl);
  for (let i = 0; i < maxLen; i++) for (const blk of blocks) if (i < blk.d.length) out.push(blk.d[i]!);
  for (let i = 0; i < ec; i++) for (const blk of blocks) out.push(blk.e[i]!);
  return out;
}

const MASKS: ((x: number, y: number) => boolean)[] = [
  (x, y) => (x + y) % 2 === 0, (_x, y) => y % 2 === 0, (x) => x % 3 === 0, (x, y) => (x + y) % 3 === 0, (x, y) => (Math.floor(x / 3) + Math.floor(y / 2)) % 2 === 0,
  (x, y) => ((x * y) % 2) + ((x * y) % 3) === 0, (x, y) => (((x * y) % 2) + ((x * y) % 3)) % 2 === 0, (x, y) => (((x + y) % 2) + ((x * y) % 3)) % 2 === 0,
];

function build(version: number, words: number[], mask: number): boolean[][] {
  const size = version * 4 + 17; const m: boolean[][] = Array.from({ length: size }, () => new Array<boolean>(size).fill(false)); const fn: boolean[][] = Array.from({ length: size }, () => new Array<boolean>(size).fill(false));
  const set = (x: number, y: number, dark: boolean) => { m[y]![x] = dark; fn[y]![x] = true; };
  const bit = (v: number, i: number) => ((v >>> i) & 1) !== 0;
  const format = (msk: number) => {
    let rem = msk; for (let i = 0; i < 10; i++) rem = (rem << 1) ^ ((rem >>> 9) * 0x537); const bits = ((msk << 10) | rem) ^ 0x5412; // level M = 00
    for (let i = 0; i <= 5; i++) set(8, i, bit(bits, i)); set(8, 7, bit(bits, 6)); set(8, 8, bit(bits, 7)); set(7, 8, bit(bits, 8)); for (let i = 9; i < 15; i++) set(14 - i, 8, bit(bits, i));
    for (let i = 0; i < 8; i++) set(size - 1 - i, 8, bit(bits, i)); for (let i = 8; i < 15; i++) set(8, size - 15 + i, bit(bits, i)); set(8, size - 8, true);
  };
  for (let i = 0; i < size; i++) { set(6, i, i % 2 === 0); set(i, 6, i % 2 === 0); }
  const finder = (cx: number, cy: number) => { for (let dy = -4; dy <= 4; dy++) for (let dx = -4; dx <= 4; dx++) { const x = cx + dx, y = cy + dy; if (x >= 0 && x < size && y >= 0 && y < size) set(x, y, Math.max(Math.abs(dx), Math.abs(dy)) !== 2 && Math.max(Math.abs(dx), Math.abs(dy)) !== 4); } };
  finder(3, 3); finder(size - 4, 3); finder(3, size - 4);
  const al = ALIGN[version]!; for (let i = 0; i < al.length; i++) for (let j = 0; j < al.length; j++) { if ((i === 0 && j === 0) || (i === 0 && j === al.length - 1) || (i === al.length - 1 && j === 0)) continue; for (let dy = -2; dy <= 2; dy++) for (let dx = -2; dx <= 2; dx++) set(al[i]! + dx, al[j]! + dy, Math.max(Math.abs(dx), Math.abs(dy)) !== 1); }
  format(0);
  if (version >= 7) { let rem = version; for (let i = 0; i < 12; i++) rem = (rem << 1) ^ ((rem >>> 11) * 0x1f25); const bits = (version << 12) | rem; for (let i = 0; i < 18; i++) { const a = size - 11 + (i % 3), b = Math.floor(i / 3); set(a, b, bit(bits, i)); set(b, a, bit(bits, i)); } }
  let i = 0;
  for (let right = size - 1; right >= 1; right -= 2) { if (right === 6) right = 5; for (let vert = 0; vert < size; vert++) for (let j = 0; j < 2; j++) { const x = right - j; const y = ((right + 1) & 2) === 0 ? size - 1 - vert : vert; if (!fn[y]![x] && i < words.length * 8) { m[y]![x] = bit(words[i >>> 3]!, 7 - (i & 7)); i++; } } }
  for (let y = 0; y < size; y++) for (let x = 0; x < size; x++) if (!fn[y]![x] && MASKS[mask]!(x, y)) m[y]![x] = !m[y]![x];
  format(mask);
  return m;
}

function penalty(m: boolean[][]): number {
  const n = m.length; let p = 0; let dark = 0;
  const line = (get: (i: number) => boolean) => { let run = 1; for (let i = 1; i < n; i++) { if (get(i) === get(i - 1)) { run++; if (run === 5) p += 3; else if (run > 5) p += 1; } else run = 1; } for (let i = 0; i + 11 <= n; i++) { const w = Array.from({ length: 11 }, (_, k) => (get(i + k) ? 1 : 0)).join(""); if (w === "10111010000" || w === "00001011101") p += 40; } };
  for (let y = 0; y < n; y++) { line((x) => m[y]![x]!); for (let x = 0; x < n; x++) if (m[y]![x]) dark++; }
  for (let x = 0; x < n; x++) line((y) => m[y]![x]!);
  for (let y = 0; y + 1 < n; y++) for (let x = 0; x + 1 < n; x++) { const c = m[y]![x]; if (c === m[y]![x + 1] && c === m[y + 1]![x] && c === m[y + 1]![x + 1]) p += 3; }
  p += (Math.ceil(Math.abs(dark * 20 - n * n * 10) / (n * n)) - 1) * 10;
  return p;
}

/** The module matrix (true = dark) for a text, or null if it does not fit versions 1 to 10 at level M. */
export function qrMatrix(text: string): boolean[][] | null {
  const bytes = new TextEncoder().encode(text);
  let version = 0; for (let v = 1; v <= 10; v++) { if (bytes.length + (v <= 9 ? 2 : 3) <= dataCapacity(v)) { version = v; break; } }
  if (!version) return null;
  const words = codewordsFor(bytes, version); let best: boolean[][] | null = null; let bestScore = Infinity;
  for (let mask = 0; mask < 8; mask++) { const m = build(version, words, mask); const s = penalty(m); if (s < bestScore) { best = m; bestScore = s; } }
  return best;
}

/** Print-ready SVG: black on white, a four-module quiet zone, crisp edges, scalable to any print size. */
export function qrSvg(text: string, label = "QR code"): string | null {
  const m = qrMatrix(text); if (!m) return null; const n = m.length; const q = 4; const d: string[] = [];
  for (let y = 0; y < n; y++) { let x = 0; while (x < n) { if (!m[y]![x]) { x++; continue; } let e = x; while (e < n && m[y]![e]) e++; d.push(`M${x + q} ${y + q}h${e - x}v1h${-(e - x)}z`); x = e; } }
  const t = n + q * 2; const esc = label.replace(/[&<>"']/g, (c) => `&#${c.charCodeAt(0)};`);
  return `<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 ${t} ${t}" width="240" height="240" role="img" aria-label="${esc}" shape-rendering="crispEdges"><rect width="${t}" height="${t}" fill="#fff"/><path d="${d.join("")}" fill="#000"/></svg>`;
}
