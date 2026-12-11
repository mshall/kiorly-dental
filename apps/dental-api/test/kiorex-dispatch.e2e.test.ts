// VE-WC (close-e2e defect, 4 Dec 2026): with dental.vertical_events on, the vertical events were queued PENDING but nothing sent them. The outbox dispatcher
// posts them, signed with the DENTAL partner registration, to the Kiorex Dental webhook; only the types that source accepts are ever posted. Synthetic data only.
import test, { after, before } from "node:test";
import assert from "node:assert/strict";
import { createServer } from "node:http";
import type { AddressInfo } from "node:net";
import { verifyWebhook } from "@kiorex/contracts";
import { PermanentDeliveryError } from "@kiorly/vertical-framework";
import { buildSite, createWorld, ok, who } from "./helpers.ts";
import type { Site, World } from "./helpers.ts";
import { dispatchOutbox, marketplaceSender } from "../src/outbox.ts";
import { MARKETPLACE_DENTAL_SOURCE } from "../src/wire.ts";
import { loadDentalConfig } from "../src/production.ts";
import { readFileSync } from "node:fs";

const SECRET = ["synthetic", "dental", "webhook", "secret", "0123456789abcdef"].join("-"); // built at runtime: never a committed literal
const received: { headers: Record<string, string | string[] | undefined>; body: string }[] = [];
const kiorex = createServer((req, res) => { let b = ""; req.on("data", (c) => (b += c)); req.on("end", () => { received.push({ headers: req.headers, body: b }); res.writeHead(200, { "content-type": "application/json" }); res.end('{"status":"APPLIED"}'); }); });
let url = ""; let w: World; let S: Site;
const fd = (org: string) => ({ ...who.viewer(org), userId: "fd-1", permissions: ["dental.view", "dental.front_desk"] });
const rows = async () => (await w.db.system((c) => c.query("select status, event from outbox where org_id=$1 order by id", [S.orgId]))).rows as { status: string; event: { name: string } }[];

before(async () => {
  await new Promise<void>((r) => kiorex.listen(0, "127.0.0.1", r)); url = `http://127.0.0.1:${(kiorex.address() as AddressInfo).port}/api/v1/webhooks/dental`;
  w = await createWorld(); S = await buildSite(w, { label: "vewc", kiorex: "CONNECTED" });
  ok(await w.call(fd(S.orgId), "POST", "/v1/patients", { patientRef: "vp1", dob: "1990-01-01", profile: { fullName: "Synthetic Person", locale: "en", allergies: [], conditions: [], medications: [] } }));
});
after(async () => { await w.close(); await new Promise<void>((r) => kiorex.close(() => r())); });

test("config: the dispatcher is off unless the webhook URL, the client key and the secret are all set", () => {
  const base = { KD_MODE: "simulated", KX_ENV: "dev" };
  assert.equal(loadDentalConfig({ ...base, KD_KIOREX_WEBHOOK_URL: url, KD_KIOREX_CLIENT_KEY: "pr_dental" }).kiorexWebhook, undefined);
  assert.equal(loadDentalConfig({ ...base, KD_KIOREX_CLIENT_KEY: "pr_dental", KX_SECRET_DENTAL_WEBHOOK: SECRET }).kiorexWebhook, undefined);
  assert.deepEqual(loadDentalConfig({ ...base, KD_KIOREX_WEBHOOK_URL: url, KD_KIOREX_CLIENT_KEY: "pr_dental", KX_SECRET_DENTAL_WEBHOOK: SECRET }).kiorexWebhook, { url, clientKey: "pr_dental", secret: SECRET });
  const main = readFileSync(new URL("../src/main.ts", import.meta.url), "utf8");
  assert.match(main, /if \(cfg\.kiorexWebhook\) \{ const send = marketplaceSender\(cfg\.kiorexWebhook\); setInterval\(\(\) => \{ dispatchOutbox\(db, send\)/, "main.ts starts the dispatcher when configured (the defect: nothing called dispatchOutbox)");
});

test("the vertical events of a connected practice reach the Kiorex Dental webhook, signed and contract-shaped; delivered rows are SENT and never re-sent", async () => {
  ok(await w.call(who.kiorly(S.orgId), "PUT", `/v1/admin/organizations/${S.orgId}/flags`, { flags: { "dental.vertical_events": true }, gateEvidence: { "dental.vertical_events": "TEST-GATE" } }));
  const s = ok(await w.call(fd(S.orgId), "GET", "/v1/booking/slots?serviceRef=dental_consultation&date=2027-02-11")).slots[3];
  ok(await w.call(fd(S.orgId), "POST", "/v1/booking/holds", { holdId: "ve1", serviceRef: "dental_consultation", chairId: s.chairId, startsAt: s.startsAt, patientRef: "vp1" }));
  ok(await w.call(fd(S.orgId), "POST", "/v1/booking/holds/ve1/release", {}));
  const pending = (await rows()).filter((r) => r.status === "PENDING");
  assert.deepEqual(pending.map((r) => r.event.name).sort(), ["VerticalBookingHeld", "VerticalBookingHoldResolved"]);
  assert.ok(pending.every((r) => MARKETPLACE_DENTAL_SOURCE.has(r.event.name)), "only the accepted types are ever PENDING");
  const send = marketplaceSender({ url, clientKey: "pr_dental", secret: SECRET });
  const r1 = await dispatchOutbox(w.db, send, new Date(Date.now() + 1000));
  assert.equal(r1.sent, 2); assert.equal(received.length, 2);
  for (const m of received) {
    const env = JSON.parse(m.body); assert.ok(MARKETPLACE_DENTAL_SOURCE.has(env.type)); assert.equal(env.data.product, "DENTAL"); assert.equal(env.data.orgRef, S.orgId);
    assert.ok(!m.body.includes("Synthetic Person"), "no names on the wire");
    const h = (k: string) => { const v = Object.entries(m.headers).find(([n]) => n.toLowerCase().includes(k))?.[1]; return Array.isArray(v) ? v[0] : v; };
    assert.equal(verifyWebhook({ secret: SECRET, body: m.body, timestamp: h("timestamp")!, signature: h("signature")! }).ok, true, "signed with the partner secret");
    assert.ok(Object.values(m.headers).some((v) => v === "pr_dental"), "client key header");
  }
  assert.equal((await rows()).filter((r) => r.status === "PENDING").length, 0);
  assert.equal((await dispatchOutbox(w.db, send, new Date(Date.now() + 2000))).sent, 0); assert.equal(received.length, 2);
});

test("any other type is never posted: the sender dead-letters it at once (NOT_ROUTED); domain and credential events stay local", async () => {
  const send = marketplaceSender({ url, clientKey: "pr_dental", secret: SECRET });
  for (const name of ["DentalExamSigned", "ProviderCredentialStatusChanged"]) {
    await assert.rejects(send({ eventId: `e-${name}`, name, occurredAt: new Date().toISOString(), tenantId: S.orgId, payload: {} }), (e: unknown) => e instanceof PermanentDeliveryError && (e as PermanentDeliveryError).code === "NOT_ROUTED");
  }
  assert.equal(received.length, 2, "nothing more reached Kiorex");
  assert.ok((await rows()).filter((r) => !MARKETPLACE_DENTAL_SOURCE.has(r.event.name)).every((r) => r.status !== "PENDING"), "no other type is queued for Kiorex");
});
