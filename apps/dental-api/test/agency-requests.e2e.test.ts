// Medical travel agency requests against a stand-in of the Kiorex partner API that checks the signature and the practice header.
import test, { after, before } from "node:test";
import assert from "node:assert/strict";
import { createServer } from "node:http";
import type { AddressInfo } from "node:net";
import { verifyKiorlyRequest } from "@kiorex/contracts";
import { buildSite, createWorld, ok, who } from "./helpers.ts";
import type { Site, World } from "./helpers.ts";

const KEY = "kd_dental_partner_test", SECRET = "synthetic-dental-webhook-secret-0123456789";
const seen: { orgRef: string; path: string; body: string }[] = []; let S: Site; let w: World;
const kx = createServer((req, res) => {
  let body = ""; req.on("data", (c) => (body += c)); req.on("end", () => {
    const send = (s: number, o: unknown) => { res.statusCode = s; res.setHeader("content-type", "application/json"); res.end(JSON.stringify(o)); };
    const url = new URL(req.url!, "http://x");
    if (!verifyKiorlyRequest({ headers: req.headers as never, method: req.method!, path: url.pathname, ...(body ? { body } : {}), secret: SECRET }).ok) return send(401, {});
    seen.push({ orgRef: String(req.headers["x-kiorly-org-ref"] ?? ""), path: url.pathname, body });
    if (req.method === "GET") return send(200, [{ id: "req-0001", service: "DENTAL_VISIT", status: "REQUESTED", preferredAt: null, scheduledAt: null, patientName: "Synthetic Person", agency: { nameEn: "Synthetic Travel", nameAr: "سفر" } }]);
    if (url.pathname.includes("req-gone")) return send(404, {});
    send(201, { id: "req-0001", status: JSON.parse(body).status });
  });
});
before(async () => {
  await new Promise<void>((r) => kx.listen(0, "127.0.0.1", () => r()));
  w = await createWorld({ kiorexReviews: { baseUrl: `http://127.0.0.1:${(kx.address() as AddressInfo).port}`, clientKey: KEY, secret: SECRET } });
  S = await buildSite(w, { label: "agr" });
});
after(async () => { kx.close(); await w.close(); });

test("off until the gate is recorded; then the practice lists and answers its own requests, audited by id and status only", async () => {
  const a = who.admin(S.orgId);
  assert.equal((await w.call(a, "GET", "/v1/agency-requests")).body.code, "FEATURE_DISABLED");
  assert.equal(seen.length, 0, "nothing is asked of Kiorly while off");
  ok(await w.call(who.kiorly(S.orgId), "PUT", `/v1/admin/organizations/${S.orgId}/flags`, { flags: { "dental.agency_requests": true }, gateEvidence: { "dental.agency_requests": "TEST-FIXTURE" } }));
  const r = ok(await w.call(a, "GET", "/v1/agency-requests")); assert.equal(r.configured, true); assert.equal(r.items.length, 1);
  assert.equal((await w.call(who.viewer(S.orgId), "GET", "/v1/agency-requests")).status, 403);
  const at = "2027-03-01T09:00:00.000Z";
  assert.equal(ok(await w.call(a, "POST", "/v1/agency-requests/req-0001/response", { status: "ACCEPTED", scheduledAt: at })).status, "ACCEPTED");
  assert.deepEqual(JSON.parse(seen.at(-1)!.body), { status: "ACCEPTED", scheduledAt: at });
  assert.ok(seen.every((s) => s.orgRef === S.orgId));
  const audit = (await w.db.system((c) => c.query("select detail from audit_log where org_id=$1 and action='AGENCY_REQUEST_ANSWERED'", [S.orgId]))).rows[0];
  assert.deepEqual(audit.detail, { status: "ACCEPTED" });
  assert.equal((await w.call(a, "POST", "/v1/agency-requests/req-gone/response", { status: "DECLINED" })).status, 404);
  assert.equal((await w.call(a, "POST", "/v1/agency-requests/req-0001/response", { status: "MAYBE" })).status, 400);
});
