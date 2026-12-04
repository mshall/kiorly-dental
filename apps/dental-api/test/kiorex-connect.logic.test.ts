import assert from "node:assert/strict";
import { describe, it } from "node:test";
import { canRequest, computeDentalSteps, progressPct } from "../src/kiorex-connect.logic.ts";

describe("dental kiorex-connect steps (Mode B)", () => {
  it("blocks request until chairs, fees, licence, payout and terms are done", () => {
    const steps = computeDentalSteps({
      status: "CONSENTED",
      chairs: 1,
      pricedProcedures: 3,
      licenceRecorded: false,
      termsAccepted: true,
      payoutLabel: true,
      liveOnKiorex: false,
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
      liveOnKiorex: false,
    });
    assert.equal(canRequest(steps, "CONSENTED"), true);
    assert.ok(progressPct(steps) >= 70);
  });
});
