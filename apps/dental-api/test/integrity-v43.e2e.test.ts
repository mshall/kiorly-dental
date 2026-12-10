// V4.3 integrity: clinic business days (including daylight-saving changes), one currency per total, accepted value, cost completeness, outcomes read from
// records, registration, and a few months of a practice with injected problems next to a clean control. Synthetic data only.
import test, { after, before } from "node:test";
import assert from "node:assert/strict";
import { alertsOf } from "@kiorly/dental-domain";
import { atHour, localDate, periodBounds } from "../src/clinic-time.ts";
import { ALL_FLAGS, buildSite, createWorld, giveConsent, ok, who } from "./helpers.ts";
import type { Site, World } from "./helpers.ts";

let w: World; let S: Site;
const sent: string[] = [];
before(async () => {
  w = await createWorld({ notifier: { mode: "simulated", async send(m) { sent.push(m.text); return { providerRef: "sim" }; } } });
  S = await buildSite(w, { label: "v43", flags: [...ALL_FLAGS, "dental.financial_intelligence"] });
});
after(async () => { await w.close(); });

const as = (site: Site, userId: string, permissions: string[]) => ({ ...who.viewer(site.orgId), userId, permissions });
const adm = (site = S, id = "admin-1") => as(site, id, ["dental.view", "dental.admin", "dental.billing.view", "dental.billing.manage", "dental.assist", "dental.front_desk", "dental.plan"]);
const dr = (site = S) => who.dentist(site.orgId);
const call = async (p: any, method: string, path: string, body?: unknown) => ok(await w.call(p, method, path, body));
const at = (iso: string) => { w.clock.t = Date.parse(iso); };
const fees = (site: Site, currency = "EGP", pricesMinor: Record<string, number> = { "KD-EXAM": 30000, "KD-FILL-COMP": 80000, "KD-CROWN": 300000 }) => call(adm(site), "PUT", "/v1/config/fee-schedule", { currency, pricesMinor });
const metric = (d: any, id: string) => d.metrics.find((m: any) => m.id === id);
const fi = (d: any, id: string) => d.sections.howIsBusiness.find((m: any) => m.id === id);
async function invoice(site: Site, id: string, items = [{ code: "KD-EXAM", qty: 1 }]) {
  await call(adm(site), "POST", "/v1/invoices", { invoiceId: id, patientRef: "pt1", extraLines: items });
  await call(adm(site), "POST", `/v1/invoices/${id}/issue`, {});
}
async function acceptedPlan(site: Site, id: string, items: object[]) {
  await giveConsent(w, site.orgId, "pt1", `c-${id}`);
  await call(dr(site), "POST", "/v1/plans", { planId: id, patientRef: "pt1", items });
  await call(dr(site), "POST", `/v1/plans/${id}/present`, {});
  await call(dr(site), "POST", `/v1/plans/${id}/accept`, { by: "PATIENT", consentRef: `c-${id}` });
}

test("clinic days: a day never starts on the day before; a repeated wall time is the first one; 23 and 25 hour days", () => {
  const start = (d: string, tz: string) => new Date(atHour(d, tz, 0)).toISOString();
  assert.equal(start("2027-09-05", "America/Santiago"), "2027-09-05T04:00:00.000Z", "midnight does not exist: the day starts when the clock reaches it");
  assert.equal(localDate(start("2027-09-05", "America/Santiago"), "America/Santiago"), "2027-09-05");
  assert.equal(new Date(atHour("2027-10-31", "Europe/London", 1)).toISOString(), "2027-10-31T00:00:00.000Z", "01:00 happens twice: the first one");
  const hours = (d: string) => { const b = periodBounds(d, d, "Africa/Cairo"); return (Date.parse(b.end) - Date.parse(b.start)) / 3_600_000; };
  assert.deepEqual([hours("2027-04-30"), hours("2027-10-28"), hours("2027-06-01")], [23, 25, 24]);
  const year = periodBounds("2027-12-31", "2027-12-31", "Africa/Cairo");
  assert.deepEqual([year.start, year.end], ["2027-12-30T22:00:00.000Z", "2027-12-31T22:00:00.000Z"]);
});

test("money taken after local midnight belongs to the clinic's day, in every report", async () => {
  await fees(S);
  at("2027-02-28T22:30:00.000Z"); // 00:30 on 1 March in Cairo
  await invoice(S, "mid-1"); await call(adm(), "POST", "/v1/invoices/mid-1/payments", { amountMinor: 30000, method: "CASH" });
  const march = "from=2027-03-01&to=2027-03-01";
  const cc = await call(adm(), "GET", `/v1/command-center?${march}`);
  assert.deepEqual([metric(cc, "revenue.booked").value, metric(cc, "cash.collected").value], [30000, 30000]);
  assert.equal(metric(await call(adm(), "GET", "/v1/command-center?from=2027-02-28&to=2027-02-28"), "revenue.booked").value, 0);
  assert.equal(fi(await call(adm(), "GET", `/v1/fi/command-center?${march}`), "FI.REV.BOOKED").valueMinor, 30000);
  const rep = await call(adm(), "GET", `/v1/reports?${march}`);
  assert.deepEqual([rep.revenue.invoicedMinor, rep.revenue.collectedMinor], [30000, 30000], "the last day of a date range is included");
  const csv = await fetch(`${w.base}/v1/reports/invoices.csv?${march}`, { headers: { authorization: `Bearer ${w.tokens.sign(adm(), 60)}` } });
  assert.match(await csv.text(), /INV-\d+,2027-03-01/);
  const ledger = await call(adm(), "GET", "/v1/exports/ledger?month=2027-03"); assert.ok(ledger.rows.length >= 1, "March's accountant export carries it");
});

test("another currency is never added in, and a figure that leaves it out is not called complete", async () => {
  const T = await buildSite(w, { label: "cur", flags: [...ALL_FLAGS, "dental.financial_intelligence"] });
  at("2027-03-10T10:00:00.000Z");
  await fees(T, "USD", { "KD-EXAM": 5000 }); await invoice(T, "usd-1");
  await fees(T); await invoice(T, "egp-1");
  const range = "from=2027-03-10&to=2027-03-10";
  const cc = await call(adm(T), "GET", `/v1/command-center?${range}`); const booked = metric(cc, "revenue.booked");
  assert.deepEqual([booked.value, booked.completenessBps, cc.excludedCurrencies], [30000, 5000, ["USD"]]); assert.ok(booked.notes.length);
  const f = fi(await call(adm(T), "GET", `/v1/fi/command-center?${range}`), "FI.REV.BOOKED");
  assert.deepEqual([f.valueMinor, f.nature, f.completenessBps], [30000, "ESTIMATED", 5000]);
  const rep = await call(adm(T), "GET", `/v1/reports?${range}`); assert.deepEqual([rep.revenue.invoicedMinor, rep.revenue.excludedCurrencies], [30000, ["USD"]]);
  assert.equal((await call(adm(T), "GET", "/v1/dashboard")).billing.outstandingMinor, 30000);
  const s = await call(adm(T), "GET", "/v1/patients/pt1/summary"); assert.deepEqual([s.balanceDueMinor, s.excludedCurrencies], [30000, ["USD"]]);
});

test("accepted value is what was accepted: not a later unanswered revision, and an expired offer is only an estimate", async () => {
  const T = await buildSite(w, { label: "acc" }); at("2027-03-11T10:00:00.000Z"); await fees(T);
  await acceptedPlan(T, "a1", [{ id: "i1", procedureCode: "KD-EXAM", phase: 1 }]);
  await call(dr(T), "POST", "/v1/plans/a1/quotations", { quotationId: "qa1" });
  await call(adm(T), "POST", "/v1/quotations/qa1/decision", { decision: "ACCEPT", by: "PATIENT", signerName: "T" });
  assert.deepEqual((await call(adm(T), "GET", "/v1/dashboard/plans")).accepted, { currency: "EGP", totalMinor: 30000, plans: 1, estimated: 0, unknown: 0 });
  await fees(T, "EGP", { "KD-EXAM": 45000 });
  await call(adm(T), "POST", "/v1/plans/a1/quotations", { quotationId: "qa2" });
  const revised = (await call(adm(T), "GET", "/v1/dashboard/plans")).accepted;
  assert.equal(revised.estimated, 1, "the revision was not accepted, so the figure is an estimate");
  await call(dr(T), "POST", "/v1/plans", { planId: "w1", patientRef: "pt1", items: [{ id: "i1", procedureCode: "KD-EXAM", phase: 1 }] });
  await call(dr(T), "POST", "/v1/plans/w1/present", {}); await call(dr(T), "POST", "/v1/plans/w1/quotations", { quotationId: "qw", validDays: 1 });
  assert.equal((await call(adm(T), "GET", "/v1/dashboard/plans")).waiting[0].estimated, false);
  at("2027-03-14T10:00:00.000Z");
  assert.equal((await call(adm(T), "GET", "/v1/dashboard/plans")).waiting[0].estimated, true);
});

test("laboratory work without its lab price is not costed: no margin is claimed on it", async () => {
  const T = await buildSite(w, { label: "lab" }); at("2027-03-12T10:00:00.000Z"); await fees(T);
  await acceptedPlan(T, "lab1", [{ id: "i1", procedureCode: "KD-CROWN", phase: 1, tooth: 16 }]);
  await call(adm(T), "POST", "/v1/material-lots", { lotId: "cem", kind: "RESTORATIVE", name: "Cement", manufacturer: "M", reference: "C", lot: "1", qty: 3, unitCostMinor: 1000 });
  await call(dr(T), "POST", "/v1/material-usages", { usageId: "u1", lotId: "cem", patientRef: "pt1", planId: "lab1", itemId: "i1" });
  await call(adm(T), "POST", "/v1/invoices", { invoiceId: "lab-inv", patientRef: "pt1", planId: "lab1", itemIds: ["i1"] }); await call(adm(T), "POST", "/v1/invoices/lab-inv/issue", {});
  const m = metric(await call(adm(T), "GET", "/v1/command-center?from=2027-03-12&to=2027-03-12"), "margin.gross");
  assert.deepEqual([m.value, m.completenessBps], [null, 0]);
});

test("a visit reminder says the clinic's time, not UTC", async () => {
  const T = await buildSite(w, { label: "rem" }); at("2027-03-15T07:00:00.000Z");
  await call(adm(T), "POST", "/v1/patients", { patientRef: "r1", dob: "1990-01-01", profile: { fullName: "Reminder Person", locale: "en", messagingOptIn: true, phone: "+201000000001" } });
  await call(adm(T), "POST", "/v1/appointments", { appointmentId: "ra", patientRef: "r1", chairId: "chair1", dentistId: "dr-1", start: "2027-03-17T08:00:00.000Z", end: "2027-03-17T08:30:00.000Z", reason: "check" });
  at("2027-03-16T09:00:00.000Z"); sent.length = 0; await w.app.runReminders(T.orgId);
  assert.ok(sent.length >= 1 && sent[0]!.includes("10:00") && !sent[0]!.includes("UTC"), sent.join("|"));
});

test("registration: a masked identifier alone never breaks the record; the policy result is kept and re-checked on update; simultaneous desks are warned", async () => {
  assert.deepEqual(alertsOf({ nationalIdMasked: "x" } as never), []);
  const T = await buildSite(w, { label: "reg" });
  await call(adm(T), "POST", "/v1/patients", { patientRef: "g1", dob: "1985-05-05", profile: { fullName: "Mona Adel", locale: "en", messagingOptIn: false } });
  const got = await call(adm(T), "GET", "/v1/patients/g1"); assert.ok(got.registration.workflow && got.registration.policy === "dental" && Array.isArray(got.registration.missing));
  const up = await call(adm(T), "PUT", "/v1/patients/g1/profile", { profile: { fullName: "Mona Adel Hassan", locale: "en", messagingOptIn: false } });
  assert.ok(up.registration.updatedAt && up.registration.workflow === got.registration.workflow);
  const both = await Promise.all(["d1", "d2"].map((ref) => call(adm(T), "POST", "/v1/patients", { patientRef: ref, dob: "1991-02-03", profile: { fullName: "Karim Samir Fouad", locale: "en", messagingOptIn: false } })));
  assert.equal(both.filter((r) => r.possibleDuplicates.length > 0).length, 1, JSON.stringify(both));
});

test("bank reconciliation reads every line, not the first five hundred", async () => {
  const T = await buildSite(w, { label: "bank", flags: [...ALL_FLAGS] });
  await w.db.system((c) => c.query("insert into vertical_records(org_id,kind,id,state,data) select $1,'bank_line','l'||g,'OPEN',jsonb_build_object('lineId','l'||g,'date','2027-03-01','amountMinor',100+g,'reference','r'||g) from generate_series(1,2100) g", [T.orgId]));
  const run = await call(adm(T), "POST", "/v1/reconciliations", {});
  assert.equal(run.unmatchedLines.length, 2100);
});

test("action center: a voided invoice is not money recovered; a dismissal stands until more is at stake; thresholds are the practice's own", async () => {
  const T = await buildSite(w, { label: "ac" }); at("2027-04-01T10:00:00.000Z"); await fees(T);
  await invoice(T, "v1"); await invoice(T, "v2"); await invoice(T, "v3");
  await call(adm(T), "POST", "/v1/invoices/v2/payments", { amountMinor: 20000, method: "CASH" });
  at("2027-05-10T10:00:00.000Z");
  await call(adm(T), "POST", "/v1/actions/scan", {});
  const list = async () => (await call(adm(T), "GET", "/v1/actions")).actions as any[];
  const one = async (ref: string) => (await list()).find((a) => a.subjectId === ref);
  const move = async (ref: string, to: string, extra: object = {}) => { const a = await one(ref); await call(adm(T), "POST", "/v1/actions/move", { actionId: a.id, expectedRev: a.rev, to, ...extra }); };
  await move("v1", "UNDER_REVIEW"); await move("v1", "ASSIGNED", { assignedTo: "admin-1" }); await move("v1", "IN_PROGRESS"); await move("v1", "COMPLETED", { note: "chased" });
  await call(adm(T), "POST", "/v1/invoices/v1/void", { reason: "raised in error" });
  await move("v2", "DISMISSED", { note: "small, leave it" });
  await call(adm(T), "POST", "/v1/actions/scan", {});
  assert.equal((await one("v1")).status, "DISMISSED"); assert.equal((await one("v2")).status, "DISMISSED");
  await call(adm(T), "POST", "/v1/invoices/v2/refunds", { amountMinor: 20000, method: "CASH", reason: "returned" });
  await call(adm(T), "POST", "/v1/actions/scan", {});
  assert.equal((await one("v2")).status, "REOPENED");
  await call(adm(T), "POST", "/v1/invoices/v3/payments", { amountMinor: 30000, method: "CASH" });
  await call(adm(T), "POST", "/v1/actions/scan", {});
  assert.equal((await one("v3")).status, "DISMISSED", "paid before anyone worked it");
  await call(adm(T), "PUT", "/v1/config/dental/ORGANIZATION", { value: { detection: { arOverdueDays: 90 } }, reason: "long terms" });
  await invoice(T, "v4"); at("2027-06-25T10:00:00.000Z"); await call(adm(T), "POST", "/v1/actions/scan", {});
  assert.equal(await one("v4"), undefined, "46 days is not overdue at 90");
});

test("shared action center: the result of billing missed work is read from the invoices, not typed in; the briefing is on screen only", async () => {
  const T = await buildSite(w, { label: "out", flags: [...ALL_FLAGS, "dental.financial_intelligence"] }); at("2027-04-05T10:00:00.000Z"); await fees(T);
  await acceptedPlan(T, "o1", [{ id: "i1", procedureCode: "KD-EXAM", phase: 1 }]);
  await call(dr(T), "POST", "/v1/plans/o1/items/i1/session", {});
  await call(adm(T), "POST", "/v1/fi/detect", {});
  const item = (await call(adm(T), "GET", "/v1/fi/actions")).actions.find((a: any) => a.ruleId === "UNBILLED_SERVICE");
  let v = item.version;
  const run = async (id: string, command: object) => { const r = await w.call(adm(T, id), "POST", `/v1/fi/actions/${item.id}/commands`, { command, expectedVersion: v }); if (r.status === 200) v = r.body.version; return r; };
  for (const [id, c] of [["admin-1", { type: "investigate" }], ["admin-1", { type: "analyze", facts: ["f"], causes: ["c"] }], ["admin-1", { type: "recommend", recommendation: "bill it" }], ["admin-2", { type: "approve" }], ["admin-1", { type: "assign", assigneeId: "admin-1" }], ["admin-1", { type: "start" }], ["admin-1", { type: "complete" }]] as const) ok(await run(id, c));
  const claim = { type: "measure", method: "trust me", baselineMinor: 0, observedMinor: 9_999_999 };
  assert.equal((await run("admin-1", claim)).status, 400, "nothing is invoiced yet");
  await call(adm(T), "POST", "/v1/invoices", { invoiceId: "o-inv", patientRef: "pt1", planId: "o1", itemIds: ["i1"] }); await call(adm(T), "POST", "/v1/invoices/o-inv/issue", {});
  const done = ok(await run("admin-1", claim)); assert.deepEqual([done.measurement.observedMinor, done.measurement.baselineMinor], [30000, 0], "9,999,999 typed in is not what the records show");
  at("2027-04-06T10:00:00.000Z");
  const b = await call(adm(T), "GET", "/v1/fi/briefing?cadence=daily");
  assert.deepEqual([b.scope.from, b.scope.to, b.sending.available], ["2027-04-05", "2027-04-05", false]);
  assert.equal((await call(adm(T), "GET", "/v1/fi/briefing?cadence=weekly&locale=ar")).dir, "rtl");
  assert.equal((await w.call(who.viewer(T.orgId), "GET", "/v1/fi/briefing")).status, 403);
});

test("the dashboard arrangement survives a card that no longer exists", async () => {
  await w.db.system((c) => c.query("insert into vertical_records(org_id,kind,id,data) values($1,'ui_layout',$2,$3)", [S.orgId, "admin-1", JSON.stringify({ order: ["gone", "recall"], hidden: ["gone"] })]));
  assert.deepEqual(await call(adm(), "GET", "/v1/me/layout"), { order: ["recall"], hidden: [] });
});

test("three months of a six-chair practice: every injected problem is found, a clean control practice raises none, and one slot is booked once", async () => {
  const BAD = await buildSite(w, { label: "simbad" }); const CLEAN = await buildSite(w, { label: "simok" });
  for (const site of [BAD, CLEAN]) { at("2027-01-05T08:00:00.000Z"); await fees(site); for (let c = 2; c <= 6; c++) await call(adm(site), "POST", "/v1/chairs", { chairId: `chair${c}`, branchId: "b1", label: `Chair ${c}` }); }
  for (const [n, month] of ["01", "02", "03"].entries()) for (const site of [BAD, CLEAN]) {
    at(`2027-${month}-06T09:00:00.000Z`);
    for (let c = 1; c <= 6; c++) {
      await call(adm(site), "POST", "/v1/appointments", { appointmentId: `a${n}-${c}`, patientRef: "pt1", chairId: `chair${c}`, dentistId: `dr-${c}`, start: `2027-${month}-07T0${c}:00:00.000Z`, end: `2027-${month}-07T0${c}:30:00.000Z`, reason: "visit" });
      await invoice(site, `s${n}-${c}`); await call(adm(site), "POST", `/v1/invoices/s${n}-${c}/payments`, { amountMinor: 30000, method: "CARD" });
    }
  }
  // injected into one practice only: an unpaid invoice, an expiring material and a quotation about to lapse
  at("2027-02-01T09:00:00.000Z"); await invoice(BAD, "unpaid");
  await call(adm(BAD), "POST", "/v1/material-lots", { lotId: "exp", kind: "RESTORATIVE", name: "Old composite", manufacturer: "M", reference: "OC", lot: "1", qty: 2, unitCostMinor: 100, expiry: "2027-04-10" });
  await call(dr(BAD), "POST", "/v1/plans", { planId: "sim-q", patientRef: "pt1", items: [{ id: "i1", procedureCode: "KD-EXAM", phase: 1 }] }); at("2027-04-01T09:00:00.000Z");
  await call(dr(BAD), "POST", "/v1/plans/sim-q/quotations", { quotationId: "sim-qq", validDays: 5 });
  const scan = async (site: Site) => { await call(adm(site), "POST", "/v1/actions/scan", {}); return (await call(adm(site), "GET", "/v1/actions")).actions.map((a: any) => a.rule).sort(); };
  assert.deepEqual(await scan(BAD), ["INVOICE_OVERDUE", "MATERIAL_EXPIRING", "QUOTATION_EXPIRING"]);
  assert.deepEqual(await scan(CLEAN), []);
  const cc = await call(adm(CLEAN), "GET", "/v1/command-center?from=2027-01-01&to=2027-03-31");
  assert.deepEqual([metric(cc, "revenue.booked").value, metric(cc, "cash.collected").value, metric(cc, "ar.outstanding").value, metric(cc, "chairs.utilisation").extra.openDays > 60], [540000, 540000, 0, true]);
  const rush = await Promise.all(Array.from({ length: 8 }, (_, i) => w.call(adm(CLEAN), "POST", "/v1/appointments", { appointmentId: `rush${i}`, patientRef: "pt1", chairId: "chair1", dentistId: `other-${i}`, start: "2027-04-07T08:00:00.000Z", end: "2027-04-07T08:30:00.000Z", reason: "same slot" })));
  assert.equal(rush.filter((r) => r.status === 200).length, 1, JSON.stringify(rush.map((r) => r.status)));
});

test("a long list is paged with its true total; the figure above it still counts every record", async () => {
  const T = await buildSite(w, { label: "page", flags: [...ALL_FLAGS, "dental.financial_intelligence"] }); at("2027-03-31T12:00:00.000Z");
  await w.db.system((c) => c.query(`insert into invoices(org_id,id,number,patient_ref,invoice,status) select $1,'p'||g,'INV-'||g,'pt1',
    jsonb_build_object('id','p'||g,'number','INV-'||g,'patientRef','pt1','status','ISSUED','currency','EGP','issuedAt','2027-03-10T10:00:00.000Z',
      'lines',jsonb_build_array(jsonb_build_object('id','L1','code','KD-EXAM','qty',1,'unitMinor',30000,'discountMinor',0)),'receipts','[]'::jsonb),'ISSUED' from generate_series(1,120) g`, [T.orgId]));
  const range = "from=2027-03-01&to=2027-03-31";
  const d = await call(adm(T), "GET", `/v1/fi/command-center?${range}`); const booked = fi(d, "FI.REV.BOOKED");
  assert.deepEqual([booked.valueMinor, booked.sources.length, booked.sourceCount], [120 * 30000, 50, 120]);
  const rest = await call(adm(T), "GET", `/v1/fi/command-center/rows?${range}&list=sources&id=FI.REV.BOOKED&offset=50&limit=200`);
  assert.deepEqual([rest.total, rest.rows.length, rest.nextOffset], [120, 70, null]);
  assert.equal(new Set([...booked.sources, ...rest.rows].map((r: any) => r.sourceId)).size, 120, "no record twice, none missing");
  assert.equal(d.totals.needsAttention, d.sections.needsAttention.length + Math.max(0, d.totals.needsAttention - 50));
  assert.equal((await w.call(adm(T), "GET", `/v1/fi/command-center/rows?${range}&list=sources&id=NOPE`)).status, 404);
  assert.equal((await w.call(adm(T), "GET", `/v1/fi/command-center/rows?${range}&list=other`)).status, 400);
  assert.equal((await w.call(who.viewer(T.orgId), "GET", `/v1/fi/command-center/rows?${range}&list=needsAttention`)).status, 403);
});

test("a date of birth known only by year, or only as an estimated age, is stored as such: never matched as exact, and a possible minor is protected", async () => {
  const T = await buildSite(w, { label: "dob" }); at("2027-03-20T10:00:00.000Z");
  const reg = (ref: string, body: object, name: string) => call(adm(T), "POST", "/v1/patients", { patientRef: ref, profile: { fullName: name, locale: "en", messagingOptIn: false }, ...body });
  await reg("y1", { dob: "2006-05-17", dobPrecision: "YEAR" }, "Salma Nabil Farid"); // 21 by the stored date, possibly still 20
  const y = await call(adm(T), "GET", "/v1/patients/y1"); assert.deepEqual([y.dob, y.dobPrecision, y.age, y.youngestAge], ["2006-01-01", "YEAR", 21, 20]);
  await reg("e1", { estimatedAge: 40 }, "Hany Wagdy Samir");
  const e = await call(adm(T), "GET", "/v1/patients/e1"); assert.deepEqual([e.dob, e.dobPrecision, e.age, e.youngestAge], ["1987-03-20", "ESTIMATED", 40, 39]);
  const twin = await reg("y2", { dob: "2006-01-01" }, "Salma Nabil Farid"); assert.deepEqual(twin.possibleDuplicates.filter((m: any) => m.outcome === "VERIFIED_EXISTING"), [], "a placeholder day is not a confirmed match");
  const bad = await w.call(adm(T), "POST", "/v1/patients", { patientRef: "x1", estimatedAge: 200 }); assert.equal(bad.status, 400);
  const exact = await call(adm(T), "GET", "/v1/patients/y2"); assert.equal(exact.youngestAge, undefined);
});

test("licence, equipment and booking dates are the clinic's, after local midnight too", async () => {
  const T = await buildSite(w, { label: "days" }); at("2027-03-21T22:30:00.000Z"); // 22 March, 00:30 in Cairo
  const s = await call(adm(T), "GET", "/v1/credentials/standing/dr1"); assert.equal(s.on, "2027-03-22");
  const slots = (await call(adm(T), "GET", "/v1/booking/slots?serviceRef=dental_consultation&date=2027-03-23")).slots;
  assert.ok(slots.length > 0 && slots.every((x: any) => localDate(x.startsAt, "Africa/Cairo") === "2027-03-23"), "only that clinic day's slots");
});
