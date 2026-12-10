import { app } from "../main.js";
import { h, badge, empty, icon, tOnly, dOnly, input, select } from "../ui.js";
import { get, qs } from "../api.js";
import { t, digits, intlLocale } from "../i18n.js";
import { toothLabel } from "../odontogram.js";
import { Timeline } from "./timeline.js";
import { Widget } from "./card.js";
import { addDays, clinicTz, monthDays, monthStart, addMonths, weekOffset } from "../time.js";
import { confirmMove, movable } from "./move.js";

/** Chair schedule: today (or a week) per chair from real appointments and downtime, with filters, search and a list view. */
const kindLabel = (c) => t(`pc.${c}`);
const open = (s) => !["COMPLETED", "NO_SHOW"].includes(s);

export function ScheduleCard({ onSelect, onData }) {
  const view = { date: null, days: 1, month: false, branch: "", hidden: new Set(), q: "", mode: window.matchMedia("(max-width: 760px)").matches ? "list" : "timeline", selected: null };
  let data = null;
  const search = input({ type: "search", class: "wg-search", placeholder: t("cc2.search"), "aria-label": t("cc2.search"), onInput: () => { view.q = search.value.trim().toLowerCase(); redraw(); } });
  const seg = (name, items, get_, set) => h("div", { class: "seg", role: "group", "aria-label": name }, items.map(([v, l]) => h("button", { type: "button", "data-v": v, "aria-pressed": String(get_() === v), onClick: (e) => { set(v); for (const b of e.currentTarget.parentNode.children) b.setAttribute("aria-pressed", String(b === e.currentTarget)); } }, l)));
  const range = seg(t("cc2.range"), [[1, t("cc2.day")], [7, t("cc2.week")], [31, t("cc3.month")]], () => (view.month ? 31 : view.days), (v) => { view.month = v === 31; view.days = v === 31 ? 31 : v; load(); });
  const mode = seg(t("cc2.view"), [["timeline", t("cc2.timeline")], ["list", t("cc2.list")]], () => view.mode, (v) => { view.mode = v; redraw(); });
  const step = (d) => () => { const from = view.date ?? data?.date; view.date = view.month ? addMonths(from, d) : addDays(from, d * view.days); load(); };
  const dateIn = input({ type: "date", "aria-label": t("date"), onChange: () => { if (dateIn.value) { view.date = dateIn.value; load(); } } });
  const w = Widget({ id: "schedule", title: t("cc2.schedule"), ic: icon("schedule"), className: "wg-schedule", tools: [h("div", { class: "datestep" }, h("button", { class: "btn ghost sm", type: "button", "aria-label": t("prev"), onClick: step(-1) }, h("span", { class: "dirflip", "aria-hidden": "true" }, "‹")), dateIn, h("button", { class: "btn ghost sm", type: "button", "aria-label": t("next"), onClick: step(1) }, h("span", { class: "dirflip", "aria-hidden": "true" }, "›"))), range, mode, search] });

  const stateText = (a) => t(`state.${a.state}`);
  const teeth = (a) => (a.teeth.length ? a.teeth.map((n) => toothLabel(app.cat, n, app.numbering)).join(" · ") : "");
  const inBranch = (chairId) => !view.branch || data.chairs.find((c) => c.id === chairId)?.branchId === view.branch;
  const matches = (a) => inBranch(a.chairId) && !view.hidden.has(a.colour) && (!view.q || `${a.patientName} ${a.patientRef} ${a.reason} ${a.teeth.join(" ")}`.toLowerCase().includes(view.q));
  // the accessible name begins with the words on the block, in the same order, then adds time and type
  const name = (a) => `${[a.patientName, [teeth(a), a.reason].filter(Boolean).join(" · "), stateText(a)].filter(Boolean).join(" ")}, ${tOnly(a.start)} – ${tOnly(a.end)}, ${kindLabel(a.colour)}`;
  const itemClass = (a) => `k-${a.colour} s-${a.state}${matches(a) ? "" : " dim"}`;
  const pick = (a) => { view.selected = a.id; for (const el of w.body.querySelectorAll("[data-id]")) el.setAttribute("aria-pressed", String(el.dataset.id === a.id)); onSelect(a); };

  function legend() {
    const kinds = [...new Set(data.appointments.map((a) => a.colour))].sort();
    return h("div", { class: "wg-legend", role: "group", "aria-label": t("cc2.kinds") }, kinds.map((k) => h("button", { type: "button", class: "chip", "aria-pressed": String(!view.hidden.has(k)), onClick: (e) => { view.hidden.has(k) ? view.hidden.delete(k) : view.hidden.add(k); e.currentTarget.setAttribute("aria-pressed", String(!view.hidden.has(k))); redraw(); } }, h("i", { class: `dot k-${k}`, "aria-hidden": "true" }), kindLabel(k))));
  }
  const row = (a, withChair) => h("li", {}, h("button", { type: "button", class: `ag-item ${itemClass(a)}`, "data-id": a.id, "aria-pressed": String(a.id === view.selected), onClick: () => pick(a) },
    h("b", {}, `${tOnly(a.start)} – ${tOnly(a.end)}`), h("span", { class: "ag-name" }, a.patientName), h("span", { class: "muted" }, [withChair ? data.chairs.find((c) => c.id === a.chairId)?.label : null, kindLabel(a.colour), teeth(a), a.reason].filter(Boolean).join(" · ")), badge(stateText(a), open(a.state) ? "info" : a.state === "NO_SHOW" ? "bad" : "ok")));
  function agenda(list) {
    if (view.days === 1) return h("div", { class: "agenda" }, data.chairs.filter((c) => inBranch(c.id)).map((c) => { const mine = list.filter((a) => a.chairId === c.id); return h("div", { class: "ag-group" }, h("h3", {}, c.label, " ", c.status !== "ACTIVE" ? badge(t(`state.${c.status}`), "warn") : null), mine.length ? h("ul", {}, mine.map((a) => row(a, false))) : h("p", { class: "muted small" }, t("schedule.free"))); }));
    const day = new Intl.DateTimeFormat("en-CA", { timeZone: clinicTz(), year: "numeric", month: "2-digit", day: "2-digit" });
    return h("div", { class: "agenda week" }, Array.from({ length: view.days }, (_, i) => addDays(data.date, i)).map((d) => { const mine = list.filter((a) => day.format(new Date(a.start)) === d); return h("div", { class: "ag-group" }, h("h3", {}, new Intl.DateTimeFormat(intlLocale(), { weekday: "short", day: "numeric", month: "short", timeZone: "UTC" }).format(new Date(`${d}T00:00:00Z`)), " ", h("span", { class: "muted small" }, digits(mine.length))), mine.length ? h("ul", {}, mine.map((a) => row(a, true))) : h("p", { class: "muted small" }, t("cc2.noVisits"))); }));
  }
  /** A month at a glance: visits per clinic day; a day opens in the day view. */
  function month(list) {
    const dayOf = new Intl.DateTimeFormat("en-CA", { timeZone: clinicTz(), year: "numeric", month: "2-digit", day: "2-digit" });
    const count = {}; for (const a of list) { const d = dayOf.format(new Date(a.start)); count[d] = (count[d] ?? 0) + 1; }
    const fmt = (d, o) => new Intl.DateTimeFormat(intlLocale(), { ...o, timeZone: "UTC" }).format(new Date(`${d}T00:00:00Z`));
    const days = Array.from({ length: data.days }, (_, i) => addDays(data.date, i)); const lead = weekOffset(data.date);
    const open = (d) => { view.month = false; view.days = 1; view.date = d; for (const b of range.children) b.setAttribute("aria-pressed", String(b.dataset.v === "1")); load(); };
    return h("div", { class: "month" }, h("h3", {}, fmt(data.date, { month: "long", year: "numeric" })), h("div", { class: "month-grid" },
      Array.from({ length: 7 }, (_, i) => h("span", { class: "month-wd", "aria-hidden": "true" }, fmt(addDays("2026-01-03", i), { weekday: "short" }))),
      Array.from({ length: lead }, () => h("span", { "aria-hidden": "true" })),
      days.map((d) => { const n = count[d] ?? 0; return h("button", { type: "button", class: `month-day${n ? " has" : ""}${d === data.today ? " today" : ""}`, "data-date": d, "aria-current": d === data.today ? "date" : null, onClick: () => open(d) }, h("span", {}, fmt(d, { day: "numeric" })), " ", n ? h("b", {}, digits(n)) : null, h("span", { class: "sr-only" }, ` ${fmt(d, { month: "long" })}, ${n ? t("cc3.visitsOn", { n }) : t("cc2.noVisits")}`)); })));
  }
  function timeline() {
    const down = data.downtime.map((d) => ({ rowId: d.chairId, start: d.start < data.dayStart ? data.dayStart : d.start, end: d.end > data.dayEnd ? data.dayEnd : d.end, label: t("cc2.maintenance") }));
    return Timeline({
      rows: data.chairs.filter((c) => inBranch(c.id)).map((c) => ({ id: c.id, name: c.label, status: c.status })), items: data.appointments.filter((a) => inBranch(a.chairId)).map((a) => ({ ...a, rowId: a.chairId })), blocks: down.filter((d) => inBranch(d.rowId)),
      canMove: movable, onMove: (a, chairId, at) => confirmMove(a, data.chairs.find((c) => c.id === chairId), at, () => load(true)), start: data.dayStart, end: data.dayEnd,
      now: data.date === data.today ? data.now : null, label: t("cc2.timelineLabel"), selectedId: view.selected, onSelect: pick, itemClass, itemName: name, tickLabel: (at) => tOnly(at), nowLabel: data.date === data.today ? tOnly(data.now) : "",
      rowHead: (c) => [h("b", {}, c.name), c.status !== "ACTIVE" ? badge(t(`state.${c.status}`), "warn") : null],
      itemBody: (a) => [h("b", {}, a.patientName), " ", h("span", {}, [teeth(a), a.reason].filter(Boolean).join(" · ")), " ", h("span", { class: "tl-state" }, stateText(a))], // the spaces keep the words apart for assistive tools
    });
  }
  function footer() {
    const f = data.figures; const cell = (v, l, hint) => h("div", { class: "fig" }, h("b", {}, v), h("span", {}, l), hint ? h("small", { class: "muted" }, hint) : null);
    return h("div", { class: "wg-figs" }, cell(digits(f.remaining), t("cc2.remaining")), cell(digits(data.waitlist.waiting), t("cc2.waitlist"), data.waitlist.urgent ? t("cc2.urgent", { n: data.waitlist.urgent }) : null),
      cell(f.delay ? t("cc2.minutes", { n: f.delay.minutes }) : "—", t("cc2.delay"), f.delay ? t("cc2.delayOf", { n: f.delay.count }) : t("cc2.noData")),
      view.days === 1 ? cell(f.chairUse && f.chairUse.percent !== null ? `${digits(f.chairUse.percent)}%` : "—", t("cc2.chairUse"), f.chairUse && f.chairUse.percent !== null ? t("cc2.chairUseOf", { a: f.chairUse.bookedMinutes, b: f.chairUse.availableMinutes }) : t("cc2.noData")) : null);
  }
  function redraw() {
    if (!data) return;
    const list = data.appointments.filter(matches);
    const content = !data.chairs.length ? empty(t("schedule.noChairs"), t("schedule.noChairsHint"), app.can("dental.admin") ? h("a", { class: "btn", href: "#/settings/chairs" }, t("settings.chairs")) : null, "schedule")
      : view.month ? month(list) : view.days === 1 && view.mode === "timeline" ? timeline() : agenda(list);
    const none = data.chairs.length && !data.appointments.length ? h("p", { class: "muted", role: "status" }, t("cc2.noVisits")) : view.q && !list.length ? h("p", { class: "muted", role: "status" }, t("cc2.noMatch")) : null;
    const branches = [...new Set(data.chairs.map((c) => c.branchId))];
    if (view.branch && !branches.includes(view.branch)) view.branch = "";
    const pickBranch = branches.length > 1 ? select([["", t("cc3.allBranches")], ...branches.map((b) => [b, b])], view.branch, { "aria-label": t("cc3.branch"), class: "wg-branch", onChange: (e) => { view.branch = e.target.value; redraw(); } }) : null;
    mode.hidden = view.month; // a month has only one layout
    const filters = pickBranch ? h("div", { class: "wg-filters" }, pickBranch, legend()) : legend();
    w.body.replaceChildren(...[filters, none, content, footer()].filter(Boolean));
    // bring "now" into view inside the timeline only (works in both reading directions; the page itself does not move)
    const line = content.querySelector?.(".tl-now");
    if (line) { const box = content.getBoundingClientRect(); content.scrollLeft += line.getBoundingClientRect().left - box.left - box.width / 2; }
  }
  async function load(quiet = false) {
    const query = view.month ? { date: monthStart(view.date ?? data?.date), days: monthDays(view.date ?? data?.date) } : { date: view.date, days: view.days };
    await w.show(() => get(`/v1/calendar${qs(query)}`), (d) => {
      data = d; view.date = d.date; dateIn.value = d.date;
      if (!view.month) view.days = d.days;
      w.sub.textContent = t("cc2.scheduleSub", { chairs: d.chairs.length, dentists: d.dentists.length, time: tOnly(d.now) });
      onData(d, view.selected);
      queueMicrotask(redraw); return h("div");
    }, { quiet });
  }
  return { el: w.el, load, refresh: () => load(true), select: (id) => { view.selected = id; }, get date() { return view.date; }, dOnly };
}
