import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { dirname, join } from "node:path";
import { describe, it } from "node:test";
import { fileURLToPath } from "node:url";

const here = dirname(fileURLToPath(import.meta.url));
const apiHttp = join(here, "../../../dental-api/src/http.ts");

describe("V4-P0-BRAND connect route aliases (dental)", () => {
  it("dual-mounts hash UI aliases /kiorly-connect and /kiorex-connect onto Settings → Connect", () => {
    const main = readFileSync(join(here, "main.js"), "utf8");
    assert.match(main, /CONNECT_ALIAS/);
    assert.match(main, /"kiorly-connect"/);
    assert.match(main, /"kiorex-connect"/);
    assert.match(main, /parts = \["settings", "connect"/);
  });
  it("UI prefers /kiorly-connect while API keeps dual /v1/kiorly-connect and legacy /v1/kiorex-connect", () => {
    const settings = readFileSync(join(here, "views/settings.js"), "utf8");
    assert.match(settings, /"#\/kiorly-connect"/);
    assert.match(settings, /get\("\/v1\/kiorly-connect"\)/);
    assert.doesNotMatch(settings, /\/v1\/kiorex-connect/);
    const http = readFileSync(apiHttp, "utf8");
    assert.match(http, /"\/v1\/kiorly-connect"/);
    assert.match(http, /"\/v1\/kiorex-connect"/);
  });
});
