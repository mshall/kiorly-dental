import test, { after, before } from "node:test";
import assert from "node:assert/strict";
import { buildSite, createWorld, giveConsent, iso, ok, who, STER_POLICY } from "./helpers.ts";
import type { Site, World } from "./helpers.ts";

/** The command center's server side: clinic-day figures, downtime, plan pipeline (money by permission), follow-up and recall guards. Synthetic data only. */
let w: World; let s: Site;
const desk = (org = s.orgId) => ({ ...who.viewer(org), permissions: ["dental.view", "dental.front_desk"] });
const book = (id: string, start: string, end: string, patientRef = "pt1") => w.call(desk(), "POST", "/v1/appointments", { appointmentId: id, patientRef, chairId: "chair1", dentistId: "dr-1", reason: "check", start, end });

before(async () => { w = await createWorld(); s = await buildSite(w, { label: "dash" }); });
after(async () => { await w?.close(); });

test("a chair closed for maintenance takes no booking, offers no free slot, and the calendar reports it", async () => {
  ok(await w.call(who.admin(s.orgId), "POST", "/v1/downtime", { downtimeId: "dt1", resourceRef: "chair1", startsAt: iso("05", "00"), reason: "compressor" }));
  const r = await book("a-down", iso("10"), iso("10", "30")); assert.equal(r.body.code, "CHAIR_UNAVAILABLE", JSON.stringify(r.body));
  assert.deepEqual(ok(await w.call(desk(), "GET", "/v1/chairs/chair1/free-slots?date=2027-02-11&minutes=30")).slots, []);
  assert.equal(ok(await w.call(desk(), "GET", "/v1/calendar?date=2027-02-11")).downtime.length, 1);
  ok(await w.call(who.admin(s.orgId), "POST", "/v1/downtime/dt1/close", { endsAt: iso("09", "00") }));
  ok(await book("a-1", iso("10"), iso("10", "30")));
  assert.ok(ok(await w.call(desk(), "GET", "/v1/chairs/chair1/free-slots?date=2027-02-11&minutes=30")).slots.length > 0);
});

test("the calendar uses the clinic's day (Cairo), covers a week, and its figures come from the visits", async () => {
  // 22:30 UTC on the 11th is 00:30 on the 12th in Cairo
  const d = ok(await w.call(desk(), "GET", "/v1/calendar?date=2027-02-11"));
  assert.equal(d.timezone, "Africa/Cairo"); assert.equal(d.dayStart, "2027-02-11T07:00:00.000Z"); assert.equal(d.dayEnd, "2027-02-11T19:00:00.000Z");
  assert.equal(d.appointments.length, 1); assert.equal(d.figures.total, 1); assert.equal(d.figures.remaining, 1); assert.equal(d.figures.delay, null);
  assert.deepEqual(d.figures.chairUse, { bookedMinutes: 30, availableMinutes: 720, percent: 4 });
  w.clock.t = Date.parse("2027-02-11T22:30:00.000Z");
  assert.equal(ok(await w.call(desk(), "GET", "/v1/calendar")).date, "2027-02-12");
  w.clock.t = Date.parse("2027-02-10T08:00:00.000Z");
  const week = ok(await w.call(desk(), "GET", "/v1/calendar?date=2027-02-08&days=7")); assert.equal(week.days, 7); assert.equal(week.appointments.length, 1); assert.equal(week.figures.chairUse, null);
});

test("plan pipeline: money only with a money or planning permission, nothing from another practice, follow-up needs opt-in and respects the cooldown", async () => {
  const dr = who.dentist(s.orgId);
  ok(await w.call(who.admin(s.orgId), "PUT", "/v1/config/fee-schedule", { currency: "EGP", pricesMinor: { "KD-EXAM": 30000 } }));
  ok(await w.call(dr, "POST", "/v1/patients", { patientRef: "pt-opt", dob: "1980-01-01", profile: { fullName: "Opted In", phone: "+201000000009", locale: "en", messagingOptIn: true } }));
  for (const [planId, ref] of [["pl-no", "pt1"], ["pl-yes", "pt-opt"]]) {
    ok(await w.call(dr, "POST", "/v1/plans", { planId, patientRef: ref, items: [{ id: `${planId}-i`, procedureCode: "KD-EXAM", phase: 1 }] }));
    ok(await w.call(dr, "POST", `/v1/plans/${planId}/present`, {}));
  }
  const seen = ok(await w.call(dr, "GET", "/v1/dashboard/plans")); assert.equal(seen.counts.PRESENTED, 2); assert.equal(seen.waitingTotal, 2);
  const plain = ok(await w.call(who.viewer(s.orgId), "GET", "/v1/dashboard/plans"));
  assert.equal(plain.accepted, null); assert.ok(plain.waiting.every((p: any) => p.valueMinor === undefined), "no money without the permission");
  const other = await buildSite(w, { label: "other" });
  assert.equal(ok(await w.call(who.dentist(other.orgId), "GET", "/v1/dashboard/plans")).total, 0);
  assert.equal((await w.call(desk(other.orgId), "POST", "/v1/plans/pl-yes/follow-up", {})).status, 404);
  assert.equal((await w.call(who.viewer(s.orgId), "POST", "/v1/plans/pl-yes/follow-up", {})).status, 403);
  assert.equal(ok(await w.call(desk(), "POST", "/v1/plans/pl-no/follow-up", {})).reason, "NO_OPT_IN");
  assert.equal(ok(await w.call(desk(), "POST", "/v1/plans/pl-yes/follow-up", {})).queued, true);
  assert.equal(ok(await w.call(desk(), "POST", "/v1/plans/pl-yes/follow-up", {})).reason, "RECENTLY_REMINDED");
  await giveConsent(w, s.orgId, "pt-opt", "c-opt"); ok(await w.call(dr, "POST", "/v1/plans/pl-yes/accept", { by: "PATIENT", consentRef: "c-opt" }));
  const money = ok(await w.call(dr, "GET", "/v1/dashboard/plans")); assert.equal(money.accepted.totalMinor, 30000); assert.equal(money.accepted.currency, "EGP");
  assert.equal(money.waiting.length, 1);
});

test("recall reminders: opt-in, no repeat inside the cooldown, batch results per patient, and booking cancels what is still queued", async () => {
  for (const [recallId, patientRef] of [["r-yes", "pt-opt"], ["r-no", "pt1"]]) ok(await w.call(desk(), "POST", "/v1/recalls", { recallId, patientRef, kind: "CHECKUP", dueOn: "2027-01-01" }));
  const list = ok(await w.call(desk(), "GET", "/v1/recalls")); assert.ok(list.messageText.en && list.messageText.ar); assert.ok(list.recalls.every((r: any) => r.overdue));
  const batch = ok(await w.call(desk(), "POST", "/v1/recall-reminders", { recallIds: ["r-yes", "r-no"], channel: "SMS" }));
  assert.equal(batch.queued, 1); assert.equal(batch.skipped, 1); assert.deepEqual(batch.results.map((r: any) => r.reason), [null, "NO_OPT_IN"]);
  assert.equal(ok(await w.call(desk(), "POST", "/v1/recalls/r-yes/remind", {})).reason, "RECENTLY_REMINDED");
  ok(await w.call(desk(), "POST", "/v1/appointments", { appointmentId: "a-recall", patientRef: "pt-opt", chairId: "chair1", dentistId: "dr-1", reason: "recall", start: iso("12"), end: iso("12", "30"), recallId: "r-yes" }));
  const after_ = ok(await w.call(desk(), "GET", "/v1/recalls")).recalls.find((r: any) => r.id === "r-yes");
  assert.equal(after_.lastReminder.state, "SKIPPED"); assert.equal(after_.lastReminder.reason, "BOOKED");
  assert.equal((await w.call(desk(), "POST", "/v1/recall-reminders", { recallIds: [], channel: "SMS" })).status, 400);
});

test("quiet hours: the simulated sender holds outreach until the clinic opens", async () => {
  ok(await w.call(desk(), "POST", "/v1/recalls", { recallId: "r-night", patientRef: "pt-opt", kind: "HYGIENE", dueOn: "2027-01-01" }));
  w.clock.t = Date.parse("2027-02-25T23:30:00.000Z"); // 01:30 in Cairo, past the cooldown
  assert.equal(ok(await w.call(desk(), "POST", "/v1/recalls/r-night/remind", {})).queued, true);
  const pending = async () => (await w.db.system((c) => c.query("select state from reminders where org_id=$1 and recall_id='r-night'", [s.orgId]))).rows.map((r) => r.state);
  ok(await w.call(who.admin(s.orgId), "POST", "/v1/reminders/run", {})); assert.deepEqual(await pending(), ["PENDING"]);
  w.clock.t = Date.parse("2027-02-26T09:00:00.000Z");
  ok(await w.call(who.admin(s.orgId), "POST", "/v1/reminders/run", {})); assert.deepEqual(await pending(), ["SENT"]);
});

test("sterilizer load, results, unload: one running load per device, the unload gate when the practice asks for it, the device view is information only", async () => {
  const a = who.assistant(s.orgId), adm = who.admin(s.orgId);
  ok(await w.call(adm, "PUT", "/v1/config/dental/ORGANIZATION", { reason: "test", value: { sterilization: { ...STER_POLICY, requireUnload: true } } }));
  ok(await w.call(a, "POST", "/v1/sterilizer-loads", { loadId: "ld1", sterilizerId: "AC-7", cycleNumber: 1, program: "P134" }));
  assert.equal((await w.call(a, "POST", "/v1/sterilizer-loads", { loadId: "ld2", sterilizerId: "AC-7", cycleNumber: 2, program: "P134" })).body.code, "LOAD_RUNNING");
  const cycle = { cycleId: "cy7", sterilizerId: "AC-7", cycleNumber: 1, program: "P134", startedAt: new Date(w.clock.t).toISOString(), measured: { temperatureC: 134, holdMinutes: 5 }, chemicalIndicator: "PASS", biologicalIndicator: "PASS" };
  assert.equal((await w.call(a, "POST", "/v1/sterilizer-cycles", { ...cycle, loadId: "nope" })).status, 404);
  ok(await w.call(a, "POST", "/v1/sterilizer-cycles", { ...cycle, loadId: "ld1" }));
  assert.equal(ok(await w.call(a, "GET", "/v1/sterilizer-loads")).loads.length, 0);
  assert.equal((await w.call(a, "POST", "/v1/packs", { packId: "pk7", cycleId: "cy7", label: "Set" })).body.code, "CYCLE_NOT_UNLOADED");
  assert.equal((await w.call(who.viewer(s.orgId), "POST", "/v1/sterilizer-cycles/cy7/unload", {})).status, 403);
  ok(await w.call(a, "POST", "/v1/sterilizer-cycles/cy7/unload", {}));
  assert.equal((await w.call(a, "POST", "/v1/sterilizer-cycles/cy7/unload", {})).body.code, "ALREADY_UNLOADED");
  ok(await w.call(a, "POST", "/v1/packs", { packId: "pk7", cycleId: "cy7", label: "Set" }));
  assert.deepEqual(ok(await w.call(a, "GET", "/v1/sterilizer-devices")), { configured: false, readOnly: true, devices: [] });
});

test("saved cards are per person; the chart restriction is off by default and then limits tooth charts to clinical permissions", async () => {
  const mine = { ...desk(), userId: "u-a" }, theirs = { ...desk(), userId: "u-b" };
  ok(await w.call(mine, "PUT", "/v1/me/layout", { order: ["recall", "plans"], hidden: ["sterilization"] }));
  assert.deepEqual(ok(await w.call(mine, "GET", "/v1/me/layout")).hidden, ["sterilization"]);
  assert.deepEqual(ok(await w.call(theirs, "GET", "/v1/me/layout")), { order: [], hidden: [] });
  assert.equal((await w.call(mine, "PUT", "/v1/me/layout", { order: ["banners"], hidden: [] })).status, 400);
  const dr = who.dentist(s.orgId), viewer = who.viewer(s.orgId);
  ok(await w.call(dr, "POST", "/v1/exams", { examId: "ex-r", patientRef: "pt-opt", dentition: "PERMANENT" }));
  ok(await w.call(viewer, "GET", "/v1/patients/pt-opt/exams"));
  // the whole General settings form, as the staff app sends it
  ok(await w.call(who.admin(s.orgId), "PUT", "/v1/config/dental/ORGANIZATION", { reason: "test", value: { numbering: "FDI", minorAgeYears: 21, imagingMaxAgeDays: 180, chairTurnoverMinutes: 15, defaultLabTurnaroundDays: 7, timezone: "Africa/Cairo", dayStartHour: 9, dayEndHour: 21, remindersEnabled: true, arabicDigits: false, perio: { pocketFlagMm: 4, deepPocketMm: 6, changeFlagMm: 2 }, recallDays: { CHECKUP: 180 }, followUpCooldownDays: 7, restrictChartReads: true } }));
  for (const path of ["/v1/patients/pt-opt/exams", "/v1/exams/ex-r", "/v1/patients/pt-opt/perio", "/v1/patients/pt-opt/perio-trend"]) assert.equal((await w.call(viewer, "GET", path)).status, 403, path);
  ok(await w.call(dr, "GET", "/v1/exams/ex-r"));
});
