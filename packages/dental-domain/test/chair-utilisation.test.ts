import test from "node:test";
import assert from "node:assert/strict";
import { chairUtilisation } from "../src/chair-utilisation.ts";
import type { Chair } from "../src/resources.ts";

const chair: Chair = { id: "c1", branchId: "b", label: "1", status: "ACTIVE", capabilities: [] };
const w = { start: "2026-12-14T09:00:00Z", end: "2026-12-14T17:00:00Z" };
const b = (s: string, e: string, id = "c1") => ({ chairId: id, appointmentRef: s, start: `2026-12-14T${s}:00Z`, end: `2026-12-14T${e}:00Z` });

test("booked minutes, utilisation and gaps", () => {
  const u = chairUtilisation(chair, [b("09:00", "12:00"), b("14:00", "16:00")], w)!;
  assert.equal(u.openMinutes, 480); assert.equal(u.bookedMinutes, 300); assert.equal(u.utilisationPct, 62.5);
  assert.deepEqual(u.gaps.map((g) => g.minutes), [120, 60]);
});

test("overlapping bookings are not double counted and are flagged", () => {
  const u = chairUtilisation(chair, [b("09:00", "11:00"), b("10:00", "12:00")], w)!;
  assert.equal(u.bookedMinutes, 180); assert.equal(u.overlapping, true);
});

test("another chair's bookings and time outside the window are ignored; short gaps are not listed", () => {
  const u = chairUtilisation(chair, [b("08:00", "10:00"), b("10:10", "17:00"), b("09:00", "17:00", "c2")], w)!;
  assert.equal(u.bookedMinutes, 60 + 410); assert.equal(u.gaps.length, 0);
});

test("a chair not ACTIVE has no utilisation, never zero", () => {
  assert.equal(chairUtilisation({ ...chair, status: "MAINTENANCE" }, [], w), null);
});
