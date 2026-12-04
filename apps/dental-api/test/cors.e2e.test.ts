// CORS: only an origin on the configured allow-list gets an allow-origin header, and the value sent is the configured entry (weekly semgrep finding).
import test, { after, before } from "node:test";
import assert from "node:assert/strict";
import { createWorld } from "./helpers.ts";
import type { World } from "./helpers.ts";

let w: World;
before(async () => { w = await createWorld({}, () => ({ corsOrigins: ["https://dental.example.test"] })); });
after(async () => { await w.close(); });
test("allow-listed origin is answered; any other origin gets no CORS header", async () => {
  const ok = await fetch(`${w.base}/healthz`, { headers: { origin: "https://dental.example.test" } });
  assert.equal(ok.headers.get("access-control-allow-origin"), "https://dental.example.test");
  const bad = await fetch(`${w.base}/healthz`, { headers: { origin: "https://evil.example" } });
  assert.equal(bad.headers.get("access-control-allow-origin"), null);
  const pre = await fetch(`${w.base}/v1/patients`, { method: "OPTIONS", headers: { origin: "https://evil.example" } }); assert.equal(pre.headers.get("access-control-allow-origin"), null);
});
