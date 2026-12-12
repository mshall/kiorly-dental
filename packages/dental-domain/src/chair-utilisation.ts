import type { Chair, ChairBooking } from "./resources.ts";

/**
 * Chair utilisation and open gaps (V5 Part 8, chair scheduling). Pure, ISO timestamps.
 * Only ACTIVE chairs have capacity; a chair in maintenance or out of service is excluded, never counted as idle.
 * Overlapping bookings are merged so double-booked time is not counted twice.
 */
export interface ChairUtilisation { chairId: string; openMinutes: number; bookedMinutes: number; utilisationPct: number | null; gaps: Array<{ start: string; end: string; minutes: number }>; overlapping: boolean }

const ms = (s: string) => Date.parse(s);
const mins = (a: number, b: number) => Math.round((b - a) / 60000);

export function chairUtilisation(chair: Chair, bookings: readonly ChairBooking[], window: { start: string; end: string }, minGapMinutes = 30): ChairUtilisation | null {
  if (chair.status !== "ACTIVE") return null;
  const ws = ms(window.start), we = ms(window.end);
  if (!(we > ws)) return null;
  const mine = bookings.filter((b) => b.chairId === chair.id).map((b) => [Math.max(ms(b.start), ws), Math.min(ms(b.end), we)] as const).filter(([s, e]) => e > s).sort((a, b) => a[0] - b[0]);
  const merged: Array<[number, number]> = [];
  let overlapping = false;
  for (const [s, e] of mine) {
    const last = merged[merged.length - 1];
    if (last && s < last[1]) { overlapping = true; last[1] = Math.max(last[1], e); } else merged.push([s, e]);
  }
  const booked = merged.reduce((a, [s, e]) => a + mins(s, e), 0);
  const gaps: ChairUtilisation["gaps"] = [];
  let cur = ws;
  for (const [s, e] of [...merged, [we, we] as [number, number]]) {
    if (mins(cur, s) >= minGapMinutes) gaps.push({ start: new Date(cur).toISOString(), end: new Date(s).toISOString(), minutes: mins(cur, s) });
    cur = Math.max(cur, e);
  }
  const open = mins(ws, we);
  return { chairId: chair.id, openMinutes: open, bookedMinutes: booked, utilisationPct: Math.round((booked / open) * 1000) / 10, gaps, overlapping };
}
