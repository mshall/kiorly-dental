// The Dental manifest registers in a KVF registry and passes the conformance suite of the KVF version it pins. (The cross-vertical collision check with
// Radiology runs in kiorly-radiology against the Radiology manifest; event names are namespaced "dental." here, see the architecture tests there.)
import test from "node:test";
import assert from "node:assert/strict";
import { VerticalRegistry, runConformance } from "@kiorly/vertical-framework";
import { dentalManifest } from "@kiorly/dental-domain";

test("dental registers alone without collisions and passes conformance", () => {
  const r = new VerticalRegistry(); r.register(dentalManifest);
  assert.deepEqual(r.resolveOrder(), ["dental"]); assert.deepEqual(r.crossCheck(), []);
  const c = runConformance(dentalManifest); assert.ok(c.passed, c.failures.join("; "));
});
