import { app } from "../main.js";
import { h, field, select, input, modal, toast, tOnly, dOnly } from "../ui.js";
import { post } from "../api.js";
import { t } from "../i18n.js";
import { clinicDate, clinicTz, localToIso } from "../time.js";

/** Moving a booked visit: from a drag on the timeline (confirm first) or from a form (keyboard and touch). The server checks chair, dentist, hours, past and downtime. */
const WHY = ["CHAIR_TAKEN", "DENTIST_BUSY", "OUTSIDE_HOURS", "IN_THE_PAST", "CHAIR_DOWN", "NOT_MOVABLE"];
export const moveReason = (e) => { const codes = String(e?.body?.message ?? "").split(",").filter((c) => WHY.includes(c)); return codes.length ? codes.map((c) => t(`cal.why.${c}`)).join(" · ") : e?.friendly ?? String(e); };
export const movable = (a) => ["BOOKED", "CONFIRMED"].includes(a.state) && ["dental.front_desk", "dental.plan", "dental.assist", "dental.admin"].some((p) => app.can(p));
const hhmm = (iso) => new Intl.DateTimeFormat("en-GB", { timeZone: clinicTz(), hour: "2-digit", minute: "2-digit", hourCycle: "h23" }).format(new Date(iso));

async function send(a, chairId, startMs, done) {
  const len = Date.parse(a.end) - Date.parse(a.start);
  try { await post(`/v1/appointments/${encodeURIComponent(a.id)}/move`, { chairId, start: new Date(startMs).toISOString(), end: new Date(startMs + len).toISOString(), expectedRev: a.rev }); toast(t("cal.moved"), "ok"); }
  catch (e) { toast(moveReason(e), "bad"); }
  done();
}
export function confirmMove(a, chair, startMs, done) {
  const at = new Date(startMs).toISOString();
  modal({ title: `${t("cal.move")} · ${a.patientName}`, body: h("p", {}, t("cc3.moveConfirm", { chair: chair.label, date: dOnly(at), time: tOnly(at) })), onClose: (ok) => { if (!ok) done(); },
    actions: (close) => [h("button", { class: "btn ghost", type: "button", onClick: () => close() }, t("cancel")), h("button", { class: "btn", type: "button", onClick: () => { close(true); send(a, chair.id, startMs, done); } }, t("cal.move"))] });
}
export function moveDialog(a, chairs, done) {
  const ch = select(chairs.filter((c) => c.status === "ACTIVE").map((c) => [c.id, c.label]), a.chairId);
  const day = input({ type: "date", value: clinicDate(a.start) }); const time = input({ type: "time", step: "900", value: hhmm(a.start) });
  modal({ title: `${t("cal.move")} · ${a.patientName}`, body: h("div", { class: "form" }, field(t("schedule.chair"), ch), field(t("date"), day), field(t("schedule.start"), time)),
    actions: (close) => [h("button", { class: "btn ghost", type: "button", onClick: () => close() }, t("cancel")), h("button", { class: "btn", type: "button", onClick: () => { const start = Date.parse(localToIso(day.value, time.value)); close(); send(a, ch.value, start, done); } }, t("cal.move"))] });
}
