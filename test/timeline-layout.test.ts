import test from "node:test";
import assert from "node:assert/strict";
// The shared timeline layout is plain JavaScript with no domain words: it is exercised here with a NON-dental fixture (meeting rooms) as the reuse proof.
const { layoutTimeline, monthsBetween } = await import(new URL("../apps/dental-web/public/js/widgets/timeline-layout.js", import.meta.url).href);

const H = (h: number, m = 0) => `2027-03-01T${String(h).padStart(2, "0")}:${String(m).padStart(2, "0")}:00.000Z`;

test("any resource schedule: rows, percentages, overlap lanes, blocks and the now line", () => {
  const L = layoutTimeline({ rows: [{ id: "room-a" }, { id: "room-b" }], items: [{ id: "m1", rowId: "room-a", start: H(9), end: H(10) }, { id: "m2", rowId: "room-a", start: H(9, 30), end: H(10, 30) }, { id: "m3", rowId: "room-b", start: H(11), end: H(12) }], blocks: [{ rowId: "room-b", start: H(9), end: H(10), label: "cleaning" }], start: H(9), end: H(13), now: H(11) });
  assert.equal(L.hours, 4); assert.equal(L.nowLeft, 50);
  const [a, b] = L.rows; assert.equal(a.lanes, 2, "overlapping bookings get separate lanes"); assert.deepEqual(a.items.map((i: any) => i.lane), [0, 1]);
  assert.equal(a.items[0].left, 0); assert.equal(a.items[0].width, 25); assert.equal(b.items[0].left, 50); assert.equal(b.blocks[0].width, 25);
});

test("the window widens to whole hours so nothing is cut off, and now outside it is not drawn", () => {
  const L = layoutTimeline({ rows: [{ id: "r" }], items: [{ id: "early", rowId: "r", start: H(7, 15), end: H(7, 45) }], blocks: [], start: H(9), end: H(11), now: H(20) });
  assert.equal(L.hours, 4); assert.equal(L.nowLeft, null); assert.equal(L.rows[0].items[0].left, 6.25);
});

test("whole months between two instants; unknown stays unknown", () => {
  assert.equal(monthsBetween("2026-01-15T00:00:00Z", "2026-07-14T00:00:00Z"), 5);
  assert.equal(monthsBetween("2026-01-15T00:00:00Z", "2026-07-15T00:00:00Z"), 6);
  assert.equal(monthsBetween(null, "2026-07-15T00:00:00Z"), null);
});
