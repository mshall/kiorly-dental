import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { dirname, join } from "node:path";
import { describe, it } from "node:test";
import { fileURLToPath } from "node:url";

const here = dirname(fileURLToPath(import.meta.url));
const apiHttp = join(here, "../../../dental-api/src/http.ts");

describe("connect routes (dental)", () => {
  it("the hash UI route /kiorly-connect opens Settings → Connect", () => {
    const main = readFileSync(join(here, "main.js"), "utf8");
    assert.match(main, /CONNECT_ALIAS/);
    assert.match(main, /"kiorly-connect"/);
    assert.match(main, /parts = \["settings", "connect"/);
  });
  it("the UI and the API both use /v1/kiorly-connect", () => {
    const settings = readFileSync(join(here, "views/settings.js"), "utf8");
    assert.match(settings, /"#\/kiorly-connect"/);
    assert.match(settings, /get\("\/v1\/kiorly-connect"\)/);
    const http = readFileSync(apiHttp, "utf8");
    assert.match(http, /"\/v1\/kiorly-connect"/);
  });
});
