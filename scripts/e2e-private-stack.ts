// Black-box E2E on a private synthetic stack: the Dental API runs as a real process (main.ts, simulated adapters) on a private port with a throwaway
// database, driven over HTTP with short-lived tokens. Synthetic data only; nothing leaves the machine.
//
//   E2E_ADMIN_URL=postgres://postgres:postgres@127.0.0.1:<port>/postgres node scripts/e2e-private-stack.ts
//
// What is NOT exercised here: the real Kiorly platform, Passport sign-in, Kiorly Pay (see the opt-in joint run), push or notification providers.
import { spawn } from "node:child_process";
import type { ChildProcess } from "node:child_process";
import { createServer } from "node:http";
import type { AddressInfo } from "node:net";
import { randomUUID } from "node:crypto";
import { setTimeout as sleep } from "node:timers/promises";
import pg from "pg";
import { TokenService as DentalTokens } from "../apps/dental-api/src/auth.ts";
import type { Principal as DentalPrincipal } from "../apps/dental-api/src/auth.ts";
import { who as dwho, buildSite as dentalSite, giveConsent } from "../apps/dental-api/test/helpers.ts";

const ADMIN = process.env.E2E_ADMIN_URL; if (!ADMIN) throw new Error("E2E_ADMIN_URL is required (a private Postgres; never a shared or live database)");
if (/kiorly|kiorex_platform|kiorex_account/.test(new URL(ADMIN).pathname)) throw new Error("refusing a shared database name");
const RUN = `${process.pid}_${Math.floor(Math.random() * 1e5)}`;
const DTOKEN = "e2e-dental-token-secret-0123456789abcdef";
const results: { step: string; ok: boolean; detail?: string }[] = [];
const check = (step: string, cond: unknown, detail?: string) => { results.push({ step, ok: !!cond, ...(detail ? { detail } : {}) }); console.log(`${cond ? "PASS" : "FAIL"}  ${step}${detail ? `  (${detail})` : ""}`); };

const admin = new pg.Client({ connectionString: ADMIN }); await admin.connect();
const dbs = { den: `kd_e2e_${RUN}` };
for (const d of Object.values(dbs)) await admin.query(`create database ${d}`);
const url = (d: string) => { const u = new URL(ADMIN); u.pathname = `/${d}`; return u.toString(); };
const freePort = async () => { const s = createServer(); await new Promise<void>((r) => s.listen(0, "127.0.0.1", () => r())); const p = (s.address() as AddressInfo).port; s.close(); return p; };
const DPORT = await freePort();
const procs: ChildProcess[] = [];
const start = (file: string, env: Record<string, string>) => { const p = spawn(process.execPath, [file], { env: { ...process.env, ...env }, stdio: ["ignore", "pipe", "pipe"] }); p.stderr?.on("data", (b) => { if (process.env.E2E_VERBOSE) process.stderr.write(b); }); procs.push(p); return p; };
start("apps/dental-api/src/main.ts", { KD_MODE: "simulated", NODE_ENV: "development", PORT: String(DPORT), DATABASE_URL: url(dbs.den), KD_TOKEN_SECRET: DTOKEN, KX_CONTRACT_STRICT: "1" });
const DBASE = `http://127.0.0.1:${DPORT}`;
for (let i = 0; i < 120; i++) { try { if ((await fetch(`${DBASE}/healthz`)).ok) break; } catch { /* starting */ } await sleep(250); }
check("the Dental API starts as a real process on a private port", (await fetch(`${DBASE}/healthz`)).ok, `dental :${DPORT}`);

const dt = new DentalTokens(DTOKEN);
async function call(base: string, token: string | null, method: string, path: string, body?: unknown, key?: string): Promise<{ status: number; body: any }> {
  const headers: Record<string, string> = { "content-type": "application/json" };
  if (token) headers.authorization = `Bearer ${token}`;
  if (method !== "GET") headers["idempotency-key"] = key ?? randomUUID();
  const res = await fetch(base + path, { method, headers, ...(body === undefined ? {} : { body: JSON.stringify(body) }) });
  const text = await res.text(); let parsed: any = text; try { parsed = JSON.parse(text); } catch { /* raw */ }
  return { status: res.status, body: parsed };
}
const code = (r: { body: any }) => r.body?.code ?? r.body?.error;
const must = async (r: Promise<{ status: number; body: any }>, what: string) => { const x = await r; if (x.status >= 300) throw new Error(`${what}: ${x.status} ${JSON.stringify(x.body).slice(0, 300)}`); return x.body; };

try {
  // ================= Dental: visit -> treatment plan -> payment (idempotent), controlled Rx refused =================
  const dworld = { call: async (p: DentalPrincipal | string | null, method: string, path: string, body?: unknown, o: { key?: string; noKey?: boolean } = {}) => call(DBASE, p ? (typeof p === "string" ? p : dt.sign(p, 600)) : null, method, path, body, o.noKey ? undefined : o.key) } as never;
  const ds = await dentalSite(dworld, { label: "e2ed" });
  const dr = dwho.dentist(ds.orgId), dadm = dwho.admin(ds.orgId), bill = { ...dwho.viewer(ds.orgId), userId: "bill-1", permissions: ["dental.view", "dental.billing.view", "dental.billing.manage"] };
  const D_ = (p: DentalPrincipal, m: string, path: string, body?: unknown, key?: string) => call(DBASE, dt.sign(p, 600), m, path, body, key);
  await must(D_(dr, "POST", "/v1/exams", { examId: "e1", patientRef: ds.patient, dentition: "PERMANENT" }), "dental exam");
  await must(D_(dr, "PUT", "/v1/exams/e1/teeth/16", { findings: [{ condition: "CARIES", surfaces: ["O"] }] }), "odontogram"); await must(D_(dr, "POST", "/v1/exams/e1/sign", {}), "sign exam");
  await must(D_(dr, "POST", "/v1/plans", { planId: "pl", patientRef: ds.patient, items: [{ id: "i1", procedureCode: "KD-EXAM", phase: 1 }, { id: "i2", procedureCode: "KD-FILL-COMP", phase: 2, tooth: 16, surfaces: ["O"] }] }), "plan");
  await must(D_(dadm, "PUT", "/v1/config/fee-schedule", { currency: "EGP", pricesMinor: { "KD-EXAM": 30000, "KD-FILL-COMP": 80000 } }), "fees (synthetic)");
  await must(D_(dr, "POST", "/v1/plans/pl/present", {}), "present"); await giveConsent(dworld, ds.orgId, ds.patient, "c-pl"); await must(D_(dr, "POST", "/v1/plans/pl/accept", { by: "PATIENT", consentRef: "c-pl" }), "accept plan");
  const sess = await must(D_(dr, "POST", "/v1/plans/pl/items/i1/session", {}), "treat");
  check("dental visit: odontogram, signed exam, two-phase plan accepted with consent, first item treated", sess.plan.items[0].status === "DONE");
  await must(D_(bill, "POST", "/v1/invoices", { invoiceId: "inv1", patientRef: ds.patient, planId: "pl", itemIds: ["i1", "i2"], extraLines: [] }), "invoice"); await must(D_(bill, "POST", "/v1/invoices/inv1/issue", {}), "issue");
  const p1 = await must(D_(bill, "POST", "/v1/invoices/inv1/payments", { amountMinor: 50000, method: "CARD", reference: "pos-1" }, "pay-e2e-0001"), "payment");
  const p2 = await must(D_(bill, "POST", "/v1/invoices/inv1/payments", { amountMinor: 50000, method: "CARD", reference: "pos-1" }, "pay-e2e-0001"), "payment replay");
  check("dental payment: a replayed request (same Idempotency-Key) never charges twice", p1.paidMinor === 50000 && p2.paidMinor === 50000, `balance ${p2.balanceMinor}`);
  const rxer = { ...dr, permissions: [...dr.permissions, "dental.prescribe"] };
  const rx = await D_(rxer, "POST", "/v1/prescriptions", { prescriptionId: "rx-c", patientRef: ds.patient, items: [{ drug: "Brand Z", dose: "1", route: "ORAL", frequency: "daily", durationDays: 2, controlled: true }], indication: "pain" });
  check("dental eRx safety: a controlled medicine is refused (422 CONTROLLED_NOT_PERMITTED)", rx.status === 422 && code(rx) === "CONTROLLED_NOT_PERMITTED", `${rx.status} ${code(rx)}`);
  const dcross = await D_(dwho.dentist(`other_${RUN}`), "GET", `/v1/patients/${ds.patient}/plans`);
  check("dental cross-tenant: another organisation cannot read this patient's plans", dcross.status >= 400 || (Array.isArray(dcross.body?.plans) && dcross.body.plans.length === 0), `status ${dcross.status}`);
} catch (e) {
  check("unexpected error", false, (e as Error).stack?.split("\n").slice(0, 3).join(" | "));
} finally {
  for (const p of procs) p.kill("SIGTERM"); await sleep(500);
  for (const d of Object.values(dbs)) await admin.query(`drop database if exists ${d} with (force)`).catch(() => undefined);
  await admin.end();
  const failed = results.filter((r) => !r.ok);
  console.log(`\n${results.length - failed.length}/${results.length} checks passed`);
  if (process.env.E2E_REPORT) (await import("node:fs")).writeFileSync(process.env.E2E_REPORT, JSON.stringify({ at: new Date().toISOString(), checks: results }, null, 2));
  process.exit(failed.length ? 1 : 0);
}
