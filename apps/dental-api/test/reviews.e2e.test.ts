// S08 provider replies to Kiorex reviews (KVF 1.11 reviewsClient) against a stand-in of the Kiorex partner API that checks the signature and the practice
// header: only this practice's reviews are shown and answered; each reply is audited by id and length only; not configured is an answer, not an error.
import test, { after, before } from "node:test";
import assert from "node:assert/strict";
import { createServer } from "node:http";
import type { AddressInfo } from "node:net";
import { verifyKiorlyRequest } from "@kiorex/contracts";
import { buildSite, createWorld, ok, who } from "./helpers.ts";
import type { Site, World } from "./helpers.ts";

const KEY = "kd_dental_partner_test", SECRET = "synthetic-dental-webhook-secret-0123456789";
const seen: { orgRef: string; path: string }[] = []; let S: Site; let w: World; let W0: World;
const reviews = () => [
  { id: "rv-1", providerType: "DENTAL", providerRef: S.orgId, overall: 5, dimensions: { gentleness: 5 }, tags: ["kind"], comment: "Very gentle", commentPending: false, author: "S.", createdAt: "2027-02-09T10:00:00.000Z", reply: null },
  { id: "rv-2", providerType: "DENTAL", providerRef: "another-practice", overall: 2, dimensions: {}, tags: [], comment: null, commentPending: true, author: null, createdAt: "2027-02-09T11:00:00.000Z", reply: null },
];
const kx = createServer((req, res) => {
  let body = ""; req.on("data", (c) => (body += c)); req.on("end", () => {
    const send = (s: number, o: unknown) => { res.statusCode = s; res.setHeader("content-type", "application/json"); res.end(JSON.stringify(o)); };
    const url = new URL(req.url!, "http://x");
    if (!verifyKiorlyRequest({ headers: req.headers as never, method: req.method!, path: url.pathname, ...(body ? { body } : {}), secret: SECRET }).ok) return send(401, { code: "UNAUTHENTICATED" });
    const orgRef = String(req.headers["x-kiorly-org-ref"] ?? ""); seen.push({ orgRef, path: url.pathname });
    if (req.method === "GET" && url.pathname === "/api/v1/vertical/reviews") return send(200, { page: 1, total: 2, items: reviews() });
    const m = /^\/api\/v1\/vertical\/reviews\/([^/]+)\/reply$/.exec(url.pathname);
    if (req.method === "PUT" && m) return send(200, { id: m[1], reply: { text: JSON.parse(body).text, at: "2027-02-10T08:00:00.000Z" } });
    send(404, { code: "NOT_FOUND" });
  });
});
before(async () => {
  await new Promise<void>((r) => kx.listen(0, "127.0.0.1", () => r()));
  w = await createWorld({ kiorexReviews: { baseUrl: `http://127.0.0.1:${(kx.address() as AddressInfo).port}`, clientKey: KEY, secret: SECRET } });
  S = await buildSite(w, { label: "rvw" }); W0 = await createWorld();
});
after(async () => { kx.close(); await w.close(); await W0.close(); });

test("the manager sees only this practice's Kiorex reviews; requests are signed and name the practice", async () => {
  const r = ok(await w.call(who.admin(S.orgId), "GET", "/v1/reviews"));
  assert.equal(r.configured, true); assert.deepEqual(r.items.map((x: any) => x.id), ["rv-1"]); assert.equal(r.otherPracticesHidden, 1);
  assert.ok(seen.every((s) => s.orgRef === S.orgId), "X-Kiorly-Org-Ref is always the practice");
  assert.equal((await w.call(who.viewer(S.orgId), "GET", "/v1/reviews")).status, 403, "managers only");
});

test("a reply goes to Kiorex and is audited by id and length only; another practice's review cannot be answered; feedback flag off refuses", async () => {
  const a = who.admin(S.orgId);
  const r = ok(await w.call(a, "PUT", "/v1/reviews/rv-1/reply", { text: "Thank you for your kind words." })); assert.equal(r.reply.text, "Thank you for your kind words.");
  const audit = (await w.db.system((c) => c.query("select detail from audit_log where org_id=$1 and action='REVIEW_REPLIED'", [S.orgId]))).rows[0];
  assert.deepEqual(audit.detail, { length: 30 }); assert.ok(!JSON.stringify(audit).includes("kind words"));
  assert.equal((await w.call(a, "PUT", "/v1/reviews/rv-2/reply", { text: "x" })).body.code, "REVIEW_NOT_FOUND");
  assert.equal((await w.call(a, "PUT", "/v1/reviews/rv-1/reply", { text: "" })).status, 400);
  await w.db.system((c) => c.query("insert into flag_state(org_id,key,enabled,updated_by) values($1,'dental.feedback',false,'test') on conflict (org_id,key) do update set enabled=false", [S.orgId]));
  assert.equal((await w.call(a, "GET", "/v1/reviews")).status, 403);
});

test("not configured on this deployment: the screen gets an empty answer, a reply is refused", async () => {
  const T = await buildSite(W0, { label: "rvn" });
  const r = ok(await W0.call(who.admin(T.orgId), "GET", "/v1/reviews")); assert.deepEqual([r.configured, r.items.length], [false, 0]);
  assert.equal((await W0.call(who.admin(T.orgId), "PUT", "/v1/reviews/rv-1/reply", { text: "hi" })).body.code, "NOT_CONFIGURED");
});
