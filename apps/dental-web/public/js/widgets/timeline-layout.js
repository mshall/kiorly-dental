/**
 * Layout of a resource timeline: rows (any resource: a chair, a room, a machine) and timed items. Pure: no DOM, no imports, no domain words.
 * Positions are percentages along one axis covering the opening hours, widened to whole hours when an item or the clock falls outside them.
 * Items that overlap on one row are given separate lanes, so nothing is ever drawn on top of another.
 */
export function layoutTimeline({ rows, items, blocks = [], start, end, now = null }) {
  const H = 3_600_000;
  let from = Date.parse(start), to = Date.parse(end);
  for (const i of items) { while (Date.parse(i.start) < from) from -= H; while (Date.parse(i.end) > to) to += H; }
  const span = to - from;
  const place = (s, e) => { const a = Math.max(from, Date.parse(s)), b = Math.min(to, Date.parse(e)); return b > a ? { left: ((a - from) / span) * 100, width: ((b - a) / span) * 100 } : null; };
  const ticks = []; for (let t = from; t <= to; t += H) ticks.push({ at: new Date(t).toISOString(), left: ((t - from) / span) * 100 });
  const at = now ? Date.parse(now) : null;
  return {
    hours: span / H, ticks, from: new Date(from).toISOString(), to: new Date(to).toISOString(),
    nowLeft: at !== null && at >= from && at <= to ? ((at - from) / span) * 100 : null,
    rows: rows.map((row) => {
      const mine = items.filter((i) => i.rowId === row.id).sort((a, b) => Date.parse(a.start) - Date.parse(b.start));
      const laneEnds = [];
      const placed = mine.map((i) => { let lane = laneEnds.findIndex((e) => e <= Date.parse(i.start)); if (lane < 0) lane = laneEnds.length; laneEnds[lane] = Date.parse(i.end); return { item: i, lane, ...place(i.start, i.end) }; });
      return { row, lanes: Math.max(1, laneEnds.length), items: placed, blocks: blocks.filter((b) => b.rowId === row.id).map((b) => ({ block: b, ...place(b.start, b.end) })).filter((b) => b.width) };
    }),
  };
}
/** Whole months between two instants (0 when under a month); null when either is missing. Never a guess. */
export function monthsBetween(fromIso, toIso) {
  if (!fromIso || !toIso) return null;
  const a = new Date(fromIso), b = new Date(toIso);
  return Math.max(0, (b.getUTCFullYear() - a.getUTCFullYear()) * 12 + b.getUTCMonth() - a.getUTCMonth() - (b.getUTCDate() < a.getUTCDate() ? 1 : 0));
}
