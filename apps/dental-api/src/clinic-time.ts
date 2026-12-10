/** The clinic's own calendar: days and wall-clock hours in its time zone, independent of the host's zone. */
const offsetAt = (t: number, tz: string): number => {
  const p = Object.fromEntries(new Intl.DateTimeFormat("en-US", { timeZone: tz, hourCycle: "h23", year: "numeric", month: "2-digit", day: "2-digit", hour: "2-digit", minute: "2-digit", second: "2-digit" }).formatToParts(new Date(t)).map((x) => [x.type, x.value]));
  return Date.UTC(+p.year!, +p.month! - 1, +p.day!, +p.hour!, +p.minute!, +p.second!) - Math.floor(t / 1000) * 1000;
};
/** The instant of `hour` (0..24) on `date` in `tz`. */
export const atHour = (date: string, tz: string, hour: number): number => {
  if (hour === 24) return atHour(addDays(date, 1), tz, 0);
  const probe = Date.parse(`${date}T${String(hour).padStart(2, "0")}:00:00Z`);
  return probe - offsetAt(probe - offsetAt(probe, tz), tz);
};
export const addDays = (date: string, n: number): string => new Date(Date.parse(`${date}T00:00:00Z`) + n * 86_400_000).toISOString().slice(0, 10);
/** The calendar date at an instant, as the clinic sees it. */
export const localDate = (iso: string, tz: string): string => new Intl.DateTimeFormat("en-CA", { timeZone: tz, year: "numeric", month: "2-digit", day: "2-digit" }).format(new Date(iso));
export const dayBounds = (date: string, tz: string, startH: number, endH: number) => ({ start: new Date(atHour(date, tz, startH)).toISOString(), end: new Date(atHour(date, tz, endH)).toISOString() });
