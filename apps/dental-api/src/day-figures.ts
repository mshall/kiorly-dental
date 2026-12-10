/**
 * Day figures for the chair board, from real appointment records only. Definitions (shown in the UI):
 * remaining = visits still booked, confirmed, checked in or in the chair;
 * delay = mean minutes from scheduled start to the recorded "seated" time (early counts as 0), only for visits that have that record;
 * chair use = minutes of visits (not no-show) inside opening hours / minutes of ACTIVE chairs inside opening hours less recorded downtime. Single day only; null when unknown.
 */
interface Visit { chairId: string; start: string; end: string; state: string; seatedAt: string | null }
export function dayFigures(i: { appointments: readonly Visit[]; chairs: readonly { id: string; status: string }[]; downtime: readonly { chairId: string; start: string; end: string }[]; open?: { start: string; end: string } }) {
  const live = i.appointments.filter((a) => ["BOOKED", "CONFIRMED", "CHECKED_IN", "IN_CHAIR"].includes(a.state));
  const seated = i.appointments.filter((a) => a.seatedAt);
  const delay = seated.length ? { minutes: Math.round(seated.reduce((s, a) => s + Math.max(0, Date.parse(a.seatedAt!) - Date.parse(a.start)), 0) / seated.length / 60_000), count: seated.length } : null;
  let use: { bookedMinutes: number; availableMinutes: number; percent: number | null } | null = null;
  if (i.open) {
    const o0 = Date.parse(i.open.start), o1 = Date.parse(i.open.end); const mins = (s: string, e: string) => Math.max(0, Math.min(o1, Date.parse(e)) - Math.max(o0, Date.parse(s))) / 60_000;
    const active = new Set(i.chairs.filter((c) => c.status === "ACTIVE").map((c) => c.id));
    const available = Math.round(active.size * (o1 - o0) / 60_000 - i.downtime.filter((d) => active.has(d.chairId)).reduce((s, d) => s + mins(d.start, d.end), 0));
    const booked = Math.round(i.appointments.filter((a) => active.has(a.chairId) && a.state !== "NO_SHOW").reduce((s, a) => s + mins(a.start, a.end), 0));
    use = { bookedMinutes: booked, availableMinutes: available, percent: available > 0 ? Math.round((booked / available) * 100) : null };
  }
  return { total: i.appointments.length, remaining: live.length, waiting: i.appointments.filter((a) => a.state === "CHECKED_IN").length, inChair: i.appointments.filter((a) => a.state === "IN_CHAIR").length,
    done: i.appointments.filter((a) => a.state === "COMPLETED").length, noShow: i.appointments.filter((a) => a.state === "NO_SHOW").length, delay, chairUse: use };
}
