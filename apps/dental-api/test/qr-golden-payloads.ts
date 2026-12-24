import { createHash } from "node:crypto";

/**
 * Deterministic payload corpus for the dental QR golden test (W392): synthetic portal URLs in the real shape (`<base>/p/<slug>?s=qr`, built by
 * `publicQrUrl`), every length from 0 to the 213 byte product limit, Arabic and accented text (UTF-8), digits only and upper-case only texts,
 * and lengths past the limit (the product returns null there).
 */
const ALNUM = "abcdefghijklmnopqrstuvwxyz0123456789-";
function lcg(seed: number): () => number {
  let s = seed >>> 0;
  return () => { s = (Math.imul(s, 1664525) + 1013904223) >>> 0; return s / 0x100000000; };
}
export function dentalPayloads(): string[] {
  const rnd = lcg(3923);
  const pick = (n: number) => Array.from({ length: n }, () => ALNUM[Math.floor(rnd() * ALNUM.length)]).join("");
  const bases = ["https://dental.example", "https://dental.test.example", "http://localhost:5190", "https://clinic-smile.example.test"];
  const out: string[] = [];
  for (const b of bases) for (let i = 0; i < 15; i += 1) out.push(`${b}/p/${pick(6 + Math.floor(rnd() * 30))}?s=${["qr", "poster", "card"][i % 3]}`);
  out.push("https://dental.example/p/smile-test?s=qr", "https://dental.example/p/a");
  for (let n = 0; n <= 213; n += 1) out.push(("https://dental.example/p/" + pick(220)).slice(0, n));
  for (let n = 1; n <= 20; n += 1) out.push("عيادة الأسنان المبتسمة ".repeat(n).slice(0, 70 + n * 3));
  out.push("1234567890".repeat(21), "ABCDEFGHIJ".repeat(21), "\u00e9".repeat(106), "same", "x".repeat(211), "x".repeat(213), "x".repeat(214), "x".repeat(300));
  return out;
}
export const sha256 = (s: string): string => createHash("sha256").update(s).digest("hex");
