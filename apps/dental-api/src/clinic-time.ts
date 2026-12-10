/** The clinic's own calendar: days and wall-clock hours in its time zone, independent of the host's zone. */
const formatters = new Map<string, Intl.DateTimeFormat>();
const fmt = (key: string, locale: string, o: Intl.DateTimeFormatOptions) => { let f = formatters.get(key); if (!f) { f = new Intl.DateTimeFormat(locale, o); formatters.set(key, f); } return f; };
const offsetAt = (t: number, tz: string): number => {
  const p = Object.fromEntries(fmt(`o:${tz}`, "en-US", { timeZone: tz, hourCycle: "h23", year: "numeric", month: "2-digit", day: "2-digit", hour: "2-digit", minute: "2-digit", second: "2-digit" }).formatToParts(new Date(t)).map((x) => [x.type, x.value]));
  return Date.UTC(+p.year!, +p.month! - 1, +p.day!, +p.hour!, +p.minute!, +p.second!) - Math.floor(t / 1000) * 1000;
};
/**
 * The instant of `hour` (0..24) on `date` in `tz`. A wall time that happens twice (clocks put back) is the first one; a wall time that does not exist (clocks put
 * forward) is the same distance after the change, so the start of a day never falls on the day before.
 */
export const atHour = (date: string, tz: string, hour: number): number => {
  if (hour === 24) return atHour(addDays(date, 1), tz, 0);
  const wall = Date.parse(`${date}T${String(hour).padStart(2, "0")}:00:00Z`);
  const offsets = [offsetAt(wall - 86_400_000, tz), offsetAt(wall + 86_400_000, tz)];
  const real = offsets.map((o) => wall - o).filter((t) => offsetAt(t, tz) === wall - t);
  return real.length ? Math.min(...real) : wall - offsets[0]!;
};
export const addDays = (date: string, n: number): string => new Date(Date.parse(`${date}T00:00:00Z`) + n * 86_400_000).toISOString().slice(0, 10);
/** The calendar date at an instant, as the clinic sees it. */
export const localDate = (iso: string, tz: string): string => fmt(`d:${tz}`, "en-CA", { timeZone: tz, year: "numeric", month: "2-digit", day: "2-digit" }).format(new Date(iso));
/** Wall-clock HH:MM at an instant, as the clinic sees it. */
export const localTime = (iso: string, tz: string): string => fmt(`t:${tz}`, "en-GB", { timeZone: tz, hourCycle: "h23", hour: "2-digit", minute: "2-digit" }).format(new Date(iso));
export const dayBounds = (date: string, tz: string, startH: number, endH: number) => ({ start: new Date(atHour(date, tz, startH)).toISOString(), end: new Date(atHour(date, tz, endH)).toISOString() });
/** A reporting period of clinic calendar days, both inclusive, as the half-open instant range [start, end). */
export const periodBounds = (from: string, to: string, tz: string) => ({ start: new Date(atHour(from, tz, 0)).toISOString(), end: new Date(atHour(addDays(to, 1), tz, 0)).toISOString() });
/** A report bound given as a calendar day means the clinic's whole day; an instant is taken as it is. `end` is exclusive. */
export const bound = (v: string, tz: string, edge: "start" | "end"): string => (/^\d{4}-\d{2}-\d{2}$/.test(v) ? new Date(atHour(edge === "end" ? addDays(v, 1) : v, tz, 0)).toISOString() : v);
/** Days in the period on which the practice calendar is open (weekdays as 0 = Sunday). */
export const openDayCount = (from: string, to: string, weekdays: readonly number[]): number => { let n = 0; for (let d = Date.parse(from); d <= Date.parse(to); d += 86_400_000) if (weekdays.includes(new Date(d).getUTCDay())) n++; return n; };
