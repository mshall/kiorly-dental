import assert from "node:assert/strict";
import { describe, it } from "node:test";
import { canRequest, computeDentalSteps, progressPct } from "../src/kiorly-connect.logic.ts";
import { connectKek, sealForTest, unseal } from "../src/kiorly-connect.ts";

describe("dental kiorly-connect steps (Mode B)", () => {
  it("blocks request until chairs, fees, licence, payout and terms are done", () => {
    const steps = computeDentalSteps({
      status: "CONSENTED",
      chairs: 1,
      pricedProcedures: 3,
      licenceRecorded: false,
      termsAccepted: true,
      payoutLabel: true,
      liveOnKiorly: false,
    });
    assert.equal(canRequest(steps, "CONSENTED"), false);
  });

  it("allows request when every required step is done", () => {
    const steps = computeDentalSteps({
      status: "CONSENTED",
      chairs: 2,
      pricedProcedures: 5,
      licenceRecorded: true,
      termsAccepted: true,
      payoutLabel: true,
      liveOnKiorly: false,
    });
    assert.equal(canRequest(steps, "CONSENTED"), true);
    assert.ok(progressPct(steps) >= 70);
  });
});

describe("Kiorly Connect key fails closed in production", () => {
  it("production without INTEGRATION_KEK, with a short one or with the development key: SECRETS_NOT_CONFIGURED; development keeps its fallback", () => {
    for (const k of [undefined, "short", "dev-kek-change-me-dev-kek-change-me!"]) assert.throws(() => connectKek({ KD_MODE: "production", ...(k ? { INTEGRATION_KEK: k } : {}) }), (e: { code?: string }) => e.code === "SECRETS_NOT_CONFIGURED");
    assert.equal(connectKek({ KD_MODE: "production", INTEGRATION_KEK: "k".repeat(32) }), "k".repeat(32));
    assert.equal(connectKek({ KD_MODE: "simulated" }), "dev-kek-change-me-dev-kek-change-me!");
  });
  it("the intake key is encrypted at rest (v2), opens with the key and fails on tampering", () => {
    const value = "intake-key-SYNTHETIC-0123456789";
    const enc = sealForTest(value);
    assert.match(enc, /^v2\./); assert.ok(!enc.includes(Buffer.from(value).toString("base64url")));
    assert.equal(unseal(enc), value);
    const parts = enc.split("."); parts[2] = Buffer.from("x" + Buffer.from(parts[2]!, "base64url").toString("latin1"), "latin1").toString("base64url");
    assert.equal(unseal(parts.join(".")), undefined);
  });
});
