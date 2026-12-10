/** The clinic's own days and wall-clock times (its time zone, never the browser's). No imports: used by the node tests too. */
const parts = (ms, tz) => Object.fromEntries(new Intl.DateTimeFormat("en-US", { timeZone: tz, hourCycle: "h23", year: "numeric", month: "2-digit", day: "2-digit", hour: "2-digit", minute: "2-digit", second: "2-digit" }).formatToParts(new Date(ms)).map((x) => [x.type, x.value]));
const offset = (ms, tz) => { const p = parts(ms, tz); return Date.UTC(+p.year, +p.month - 1, +p.day, +p.hour, +p.minute, +p.second) - Math.floor(ms / 1000) * 1000; };
export const clinicTz = () => globalThis.window?.__tz ?? "Africa/Cairo";
/** A wall-clock time on a clinic day, as an instant. */
export function localToIso(day, time, tz = clinicTz()) { const guess = Date.parse(`${day}T${time}:00Z`); return new Date(guess - offset(guess - offset(guess, tz), tz)).toISOString(); }
export function clinicDate(iso, tz = clinicTz()) { const p = parts(Date.parse(iso), tz); return `${p.year}-${p.month}-${p.day}`; }
export const clinicToday = (tz = clinicTz()) => clinicDate(new Date().toISOString(), tz);
export const addDays = (date, n) => new Date(Date.parse(`${date}T00:00:00Z`) + n * 86_400_000).toISOString().slice(0, 10);
export const monthStart = (date) => `${date.slice(0, 7)}-01`;
export const monthDays = (date) => new Date(Date.UTC(+date.slice(0, 4), +date.slice(5, 7), 0)).getUTCDate();
export const addMonths = (date, n) => new Date(Date.UTC(+date.slice(0, 4), +date.slice(5, 7) - 1 + n, 1)).toISOString().slice(0, 10);
/** Empty cells before the 1st in a Saturday-first week. */
export const weekOffset = (date) => (new Date(`${monthStart(date)}T00:00:00Z`).getUTCDay() + 1) % 7;
export const dayRange = (date, days = 1, tz = clinicTz()) => ({ from: localToIso(date, "00:00", tz), to: localToIso(addDays(date, days), "00:00", tz) });
