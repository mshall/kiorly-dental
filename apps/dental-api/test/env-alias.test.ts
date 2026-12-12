import test from "node:test";
import assert from "node:assert/strict";
import { withKiorlyEnv } from "../src/env-alias.ts";
import { feedConn } from "../src/terminology.ts";

test("KIORLY_* wins; the legacy KIOREX_* key is the fallback (dual read, 12 Dec 2026)", () => {
  assert.equal(withKiorlyEnv<Record<string, string | undefined>>({ KIOREX_PAY_URL: "https://old" }).KIORLY_PAY_URL, "https://old");
  assert.equal(withKiorlyEnv<Record<string, string | undefined>>({ KIOREX_PAY_URL: "https://old", KIORLY_PAY_URL: "https://new" }).KIORLY_PAY_URL, "https://new");
  assert.equal(withKiorlyEnv<Record<string, string | undefined>>({ KD_KIOREX_CLIENT_KEY: "k" }).KD_KIORLY_CLIENT_KEY, "k");
  assert.equal(withKiorlyEnv<Record<string, string | undefined>>({ OTHER: "x" }).OTHER, "x");
});
test("consumers accept either spelling", () => {
  assert.equal(feedConn({ KIOREX_REFERENCE_FEED_CLIENT_KEY: "feedkey01", KIOREX_REFERENCE_FEED_CLIENT_SECRET: "s".repeat(32), KIOREX_API_URL: "https://x.example/api" })?.key, "feedkey01");
  assert.equal(feedConn({ KIORLY_REFERENCE_FEED_CLIENT_KEY: "feedkey01", KIORLY_REFERENCE_FEED_CLIENT_SECRET: "s".repeat(32), KIORLY_API_URL: "https://x.example/api" })?.key, "feedkey01");
});
