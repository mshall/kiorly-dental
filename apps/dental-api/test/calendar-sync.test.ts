// Professional calendar sync: off by default, ids and times only, retry after an outage, cancellation and unlinked dentists.
import test from "node:test";
import assert from "node:assert/strict";
import { calendarReserve, calendarSync, calendarSyncConfig } from "../src/calendar-sync.ts";

const row = (id: string, o: Record<string, unknown> = {}) => ({ org_id: "o1", id, dentist_id: "d1", starts_at: new Date("2027-01-05T09:00:00Z"), ends_at: new Date("2027-01-05T09:30:00Z"), state: "BOOKED", rv: 1, ...o });
function setup(rows: ReturnType<typeof row>[], answer: (path: string, body: Record<string, string>) => number) {
  const calls: Array<{ path: string; body: Record<string, string> }> = [];
  const db = { system: async (fn: (c: unknown) => unknown) => fn({ query: async () => ({ rows }) }) };
  const send = (async (url: URL, init: { body: string }) => {
    const path = url.pathname.replace("/api/v1/professional/product", "");
    const body = JSON.parse(init.body);
    calls.push({ path, body });
    return new Response("{}", { status: answer(path, body) });
  }) as unknown as typeof fetch;
  return { tick: calendarSync(db as never, { url: "https://kx.test", productKey: "ff_kiorly-dental_dev", productSecret: "s", orgs: ["o1"] }, send), calls };
}

test("off unless the address, key, secret and organisations are all set", () => {
  const env = { KIOREX_PRO_CALENDAR_URL: "https://kx.test/", KIOREX_PRO_CALENDAR_PRODUCT_KEY: "k", KX_SECRET_PRO_CALENDAR: "s" };
  assert.equal(calendarSyncConfig(env), undefined);
  assert.deepEqual(calendarSyncConfig({ ...env, KD_PRO_CALENDAR_ORGS: "o1, o2" })?.orgs, ["o1", "o2"]);
});

test("sends ids and times only, frees a cancelled time, and sends a row again only when it changes", async () => {
  const rows = [row("a1"), row("a2", { state: "CANCELLED" })];
  const { tick, calls } = setup(rows, () => 200);
  assert.equal((await tick()).sent, 2);
  assert.deepEqual(calls[0]!, { path: "/records", body: { orgRef: "o1", reference: "a1", source: "DENTAL", practitionerRef: "d1", category: "APPOINTMENT", startsAt: "2027-01-05T09:00:00.000Z", endsAt: "2027-01-05T09:30:00.000Z" } });
  assert.equal(calls[1]!.path, "/holds/cancel");
  assert.equal((await tick()).sent, 0);
  rows[0] = row("a1", { rv: 2 });
  assert.equal((await tick()).sent, 1);
});

test("an outage keeps the rows; an unlinked dentist frees any earlier time; a refused row does not block the rest", async () => {
  let up = false;
  const { tick, calls } = setup([row("a1"), row("a2")], (path, body) => (!up ? 503 : path === "/records" ? (body.reference === "a1" ? 404 : 422) : 200));
  assert.deepEqual(await tick(), { sent: 0, refused: [], complete: false });
  up = true; calls.length = 0;
  assert.deepEqual(await tick(), { sent: 2, refused: ["o1:a2"], complete: true });
  assert.deepEqual(calls.map((c) => `${c.path} ${c.body.reference}`), ["/records a1", "/holds/cancel a1", "/records a2"]);
});

test("booking is refused only when the dentist is busy elsewhere", async () => {
  const cfg = { url: "https://kx.test", productKey: "k", productSecret: "s", orgs: ["o1"] };
  const answer = (status: number, code?: string) => (async () => new Response(JSON.stringify({ code }), { status })) as unknown as typeof fetch;
  const b = { orgId: "o1", id: "a1", dentistId: "d1", start: "2027-01-05T09:00:00Z", end: "2027-01-05T09:30:00Z" };
  await assert.rejects(calendarReserve(cfg, answer(409, "PRACTITIONER_NOT_AVAILABLE"))(b), /committed elsewhere/);
  for (const [status, code] of [[200], [404], [503], [409, "REFERENCE_IN_USE"]] as const) await calendarReserve(cfg, answer(status, code))(b);
  await calendarReserve(cfg, answer(409, "PRACTITIONER_NOT_AVAILABLE"))({ ...b, orgId: "other" });
});
