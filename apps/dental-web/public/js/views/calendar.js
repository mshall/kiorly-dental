import { route, app } from "../main.js";
import { h, mount, field, input, select, modal, toast, badge, empty, tOnly } from "../ui.js";
import { get, post } from "../api.js";
import { t, digits } from "../i18n.js";

/**
 * D01 multi-chair day calendar. Drag an appointment onto another chair or time; the API checks the chair, the dentist, opening hours, the past and
 * chair downtime, and the database exclusion constraint is the final guarantee. Keyboard and touch users get the same move through the "Move" dialog.
 */
const STEP = 15;
const WHY = ["CHAIR_TAKEN", "DENTIST_BUSY", "OUTSIDE_HOURS", "IN_THE_PAST", "CHAIR_DOWN", "NOT_MOVABLE"];
const reason = (e) => { const codes = String(e?.body?.message ?? "").split(",").filter((c) => WHY.includes(c)); return codes.length ? codes.map((c) => t(`cal.why.${c}`)).join(" · ") : e?.friendly ?? String(e); };
const today = () => new Date().toISOString().slice(0, 10);
const tz = () => window.__tz ?? "Africa/Cairo";
const hhmm = (iso) => new Intl.DateTimeFormat("en-GB", { timeZone: tz(), hour: "2-digit", minute: "2-digit", hourCycle: "h23" }).format(new Date(iso));
/** A wall-clock time on a day in the clinic's zone, as an instant (independent of the browser's own zone). */
function localToIso(day, time) {
  const off = (ms) => { const p = Object.fromEntries(new Intl.DateTimeFormat("en-US", { timeZone: tz(), hourCycle: "h23", year: "numeric", month: "2-digit", day: "2-digit", hour: "2-digit", minute: "2-digit", second: "2-digit" }).formatToParts(new Date(ms)).map((x) => [x.type, x.value])); return Date.UTC(+p.year, +p.month - 1, +p.day, +p.hour, +p.minute, +p.second) - ms; };
  const guess = Date.parse(`${day}T${time}:00Z`); return new Date(guess - off(guess - off(guess))).toISOString();
}

route("calendar", async (main) => {
  const params = new URLSearchParams(location.hash.split("?")[1] ?? ""); const dateIn = input({ type: "date", value: params.get("date") ?? today(), "aria-label": t("date") });
  const host = h("div"); const live = h("p", { class: "sr-only", "aria-live": "polite" });
  main.append(h("div", { class: "page-head" }, h("h1", {}, t("nav.calendar")), h("div", { class: "row noprint" }, dateIn)), h("p", { class: "muted" }, t("cal.hint")), live, host);
  dateIn.addEventListener("change", load);
  const canMove = app.can("dental.front_desk") || app.can("dental.plan") || app.can("dental.assist") || app.can("dental.admin");
  async function move(a, chairId, start, end) {
    try { await post(`/v1/appointments/${encodeURIComponent(a.id)}/move`, { chairId, start, end, expectedRev: a.rev }); live.textContent = t("cal.moved"); toast(t("cal.moved"), "ok"); await load(); }
    catch (e) { live.textContent = reason(e); toast(reason(e), "bad"); }
  }
  function dialog(a, chairs) {
    const ch = select(chairs.filter((c) => c.status === "ACTIVE").map((c) => [c.id, c.label]), a.chairId); const tm = input({ type: "time", step: 900, value: hhmm(a.start) });
    modal({ title: `${t("cal.move")} · ${a.patientName}`, body: h("div", { class: "form" }, field(t("schedule.chair"), ch), field(t("schedule.start"), tm)),
      actions: (close) => [h("button", { class: "btn ghost", onClick: () => close() }, t("cancel")), h("button", { class: "btn", onClick: async () => { const start = localToIso(dateIn.value, tm.value); const len = Date.parse(a.end) - Date.parse(a.start); close(); await move(a, ch.value, start, new Date(Date.parse(start) + len).toISOString()); } }, t("cal.move"))] });
  }
  function load() {
    return mount(host, () => get(`/v1/calendar?date=${dateIn.value}`), (c) => {
      if (!c.chairs.length) return empty(t("schedule.noChairs"), t("schedule.noChairsHint"), null, "schedule");
      const t0 = Date.parse(c.dayStart), rows = Math.max(1, Math.round((Date.parse(c.dayEnd) - t0) / (STEP * 60_000)));
      const grid = h("div", { class: "cal" });
      grid.style.gridTemplateColumns = `4rem repeat(${c.chairs.length}, minmax(9rem, 1fr))`; grid.style.gridTemplateRows = `auto repeat(${rows}, 1.6rem)`;
      grid.append(h("div", { class: "cal-corner" }));
      c.chairs.forEach((ch, n) => { const hd = h("h2", { class: "cal-head" }, ch.label, " ", ch.status !== "ACTIVE" ? badge(t(`state.${ch.status}`), "warn") : null); hd.style.gridColumn = String(n + 2); hd.style.gridRow = "1"; grid.append(hd); });
      for (let r = 0; r < rows; r++) {
        const at = new Date(t0 + r * STEP * 60_000).toISOString();
        if (r % 4 === 0) { const lb = h("div", { class: "cal-time" }, digits(tOnly(at))); lb.style.gridRow = `${r + 2} / span ${Math.min(4, rows - r)}`; lb.style.gridColumn = "1"; grid.append(lb); }
        c.chairs.forEach((ch, n) => {
          const down = c.downtime.some((d) => d.chairId === ch.id && d.start <= at && d.end > at);
          const cell = h("div", { class: `cal-cell${down ? " down" : ""}${r % 4 === 0 ? " hour" : ""}`, "data-chair": ch.id, "data-at": at });
          cell.style.gridRow = String(r + 2); cell.style.gridColumn = String(n + 2);
          if (canMove) {
            cell.addEventListener("dragover", (e) => { e.preventDefault(); cell.classList.add("over"); }); cell.addEventListener("dragleave", () => cell.classList.remove("over"));
            cell.addEventListener("drop", (e) => { e.preventDefault(); cell.classList.remove("over"); const a = c.appointments.find((x) => x.id === e.dataTransfer.getData("text/plain")); if (!a) return; const len = Date.parse(a.end) - Date.parse(a.start); move(a, ch.id, at, new Date(Date.parse(at) + len).toISOString()); });
          }
          grid.append(cell);
        });
      }
      for (const a of c.appointments) {
        const col = c.chairs.findIndex((x) => x.id === a.chairId); if (col < 0) continue;
        const r0 = Math.max(0, Math.round((Date.parse(a.start) - t0) / (STEP * 60_000))), span = Math.max(1, Math.round((Date.parse(a.end) - Date.parse(a.start)) / (STEP * 60_000)));
        const movable = canMove && ["BOOKED", "CONFIRMED"].includes(a.state);
        const card = h("article", { class: `cal-appt c-${a.colour} s-${a.state}`, draggable: movable ? "true" : null, "data-id": a.id, "aria-label": `${a.patientName}, ${tOnly(a.start)}` },
          h("b", {}, a.patientName), h("span", {}, `${digits(tOnly(a.start))} · ${a.reason ?? ""}`), h("span", { class: "muted" }, `${t(`state.${a.state}`)} · ${a.dentistId}`),
          movable ? h("button", { class: "btn ghost sm", "aria-label": `${t("cal.move")}: ${a.patientName} ${tOnly(a.start)}`, onClick: () => dialog(a, c.chairs) }, t("cal.move")) : null);
        card.style.gridRow = `${r0 + 2} / span ${span}`; card.style.gridColumn = String(col + 2);
        if (movable) card.addEventListener("dragstart", (e) => { e.dataTransfer.setData("text/plain", a.id); e.dataTransfer.effectAllowed = "move"; });
        grid.append(card);
      }
      return h("div", { class: "cal-wrap", tabindex: "0", role: "region", "aria-label": t("nav.calendar") }, grid);
    });
  }
  await load();
});
