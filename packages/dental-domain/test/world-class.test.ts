import test from "node:test";
import assert from "node:assert/strict";
import { checkMove, splitStatement, labReadiness, checkRxTemplate, STARTER_RX_TEMPLATES, CONTROLLED_WORDS, caseAcceptance, unscheduled, draftPlan } from "../src/index.ts";

const o = { turnoverMinutes: 15, now: "2027-02-11T06:00:00.000Z", dayStart: "2027-02-11T07:00:00.000Z", dayEnd: "2027-02-11T19:00:00.000Z" };
const m = { id: "a", chairId: "c1", dentistId: "d1", start: "2027-02-11T09:00:00.000Z", end: "2027-02-11T09:30:00.000Z", state: "BOOKED" };

test("D01 checkMove: chair turnover, dentist double-booking, hours, the past, downtime and state", () => {
  assert.deepEqual(checkMove(m, [], o), []);
  assert.deepEqual(checkMove(m, [{ id: "b", chairId: "c1", dentistId: "d2", start: "2027-02-11T08:30:00.000Z", end: "2027-02-11T08:50:00.000Z", active: true }], o), ["CHAIR_TAKEN"], "the turnover tail after 08:50 reaches 09:05");
  assert.deepEqual(checkMove(m, [{ id: "b", chairId: "c1", dentistId: "d2", start: "2027-02-11T08:00:00.000Z", end: "2027-02-11T08:45:00.000Z", active: true }], o), [], "exactly at the end of the tail is free");
  assert.deepEqual(checkMove(m, [{ id: "b", chairId: "c2", dentistId: "d1", start: "2027-02-11T09:10:00.000Z", end: "2027-02-11T09:40:00.000Z", active: true }], o), ["DENTIST_BUSY"]);
  assert.deepEqual(checkMove(m, [{ id: "a", chairId: "c1", dentistId: "d1", start: m.start, end: m.end, active: true }], o), [], "the appointment never collides with itself");
  assert.deepEqual(checkMove(m, [{ id: "b", chairId: "c1", dentistId: "d1", start: m.start, end: m.end, active: false }], o), [], "cancelled bookings do not block");
  assert.ok(checkMove({ ...m, start: "2027-02-11T18:45:00.000Z", end: "2027-02-11T19:15:00.000Z" }, [], o).includes("OUTSIDE_HOURS"));
  assert.ok(checkMove(m, [], { ...o, now: "2027-02-11T10:00:00.000Z" }).includes("IN_THE_PAST"));
  assert.deepEqual(checkMove(m, [], { ...o, downtime: [{ chairId: "c1", start: "2027-02-11T08:00:00.000Z", end: "2999-01-01T00:00:00.000Z" }] }), ["CHAIR_DOWN"]);
  assert.deepEqual(checkMove({ ...m, state: "COMPLETED" }, [], o), ["NOT_MOVABLE"]);
});

test("D04 splitStatement: latest valid rule wins, floor in minor units, no rule means no share, bad percent refused", () => {
  const lines = [{ providerRef: "dr-1", producedMinor: 100_001, collectedMinor: 33_333 }, { providerRef: "dr-2", producedMinor: 5_000, collectedMinor: 5_000 }];
  const rules = [{ providerRef: "dr-1", percentBps: 3000, basis: "COLLECTED" as const, validFrom: "2026-01-01" }, { providerRef: "dr-1", percentBps: 4000, basis: "PRODUCED" as const, validFrom: "2027-01-01" }, { providerRef: "dr-1", percentBps: 9000, basis: "PRODUCED" as const, validFrom: "2027-06-01" }];
  const r = splitStatement(lines, rules, "2027-02-28");
  assert.deepEqual(r[0], { providerRef: "dr-1", basis: "PRODUCED", basisMinor: 100_001, percentBps: 4000, shareMinor: 40_000 });
  assert.equal(r[1]!.basis, "NONE"); assert.equal(r[1]!.shareMinor, 0);
  assert.throws(() => splitStatement(lines, [{ providerRef: "dr-1", percentBps: 10_001, basis: "PRODUCED", validFrom: "2027-01-01" }], "2027-02-28"));
});

test("D08 labReadiness: received is READY, due after the visit is LATE, due within the warning window is AT_RISK; other plans ignored", () => {
  const visit = { start: "2027-02-20T09:00:00.000Z", planId: "p1", itemIds: ["i1"] };
  const c = (id: string, state: string, dueAt: string, planId = "p1") => ({ id, state, dueAt, planId, planItemIds: ["i1"] });
  assert.deepEqual(labReadiness(visit, [c("a", "RECEIVED", "2027-02-25T00:00:00.000Z"), c("b", "SENT", "2027-02-21T00:00:00.000Z"), c("c", "SENT", "2027-02-19T00:00:00.000Z"), c("d", "SENT", "2027-02-10T00:00:00.000Z"), c("e", "SENT", "2027-02-21T00:00:00.000Z", "p2"), c("f", "CANCELLED", "2027-02-21T00:00:00.000Z")]),
    [{ caseId: "a", status: "READY" }, { caseId: "b", status: "LATE" }, { caseId: "c", status: "AT_RISK" }, { caseId: "d", status: "READY" }]);
});

test("D09 Rx templates: starters are valid; controlled medicines and long courses are refused", () => {
  for (const t of STARTER_RX_TEMPLATES) assert.deepEqual(checkRxTemplate(t), [], t.name);
  for (const w of CONTROLLED_WORDS) assert.ok(checkRxTemplate({ name: "x", indication: "pain", items: [{ drug: `${w.toUpperCase()} 50mg`, dose: "1", route: "ORAL", frequency: "q8h", durationDays: 3 }] }).length > 0, w);
  assert.ok(checkRxTemplate({ name: "x", indication: "pain", items: [{ drug: "ibuprofen", dose: "1", route: "ORAL", frequency: "q8h", durationDays: 45 }] }).length > 0);
});

test("D03 unscheduled and caseAcceptance: only accepted, undone, unbooked items; acceptance rate over presented plans", () => {
  const p = draftPlan({ id: "p1", patientRef: "pt", items: [{ id: "i1", procedureCode: "KD-EXAM", phase: 1 }, { id: "i2", procedureCode: "KD-EXAM", phase: 1 }] });
  assert.deepEqual(unscheduled([p], new Set(), "2027-02-11T00:00:00.000Z"), [], "a draft plan has nothing to schedule");
  const acc = { ...p, clinical: { ...p.clinical, state: "ACCEPTED" }, acceptance: { at: "2027-02-01T00:00:00.000Z" } } as typeof p;
  const u = unscheduled([acc], new Set(["p1:i1"]), "2027-02-11T00:00:00.000Z"); assert.deepEqual(u.map((x) => x.itemId), ["i2"]); assert.equal(u[0]!.daysWaiting, 10);
  assert.equal(caseAcceptance([]).rate, null);
});
