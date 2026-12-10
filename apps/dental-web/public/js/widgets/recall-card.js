import { app } from "../main.js";
import { h, badge, empty, icon, dOnly, toast, modal, field, select } from "../ui.js";
import { get, post } from "../api.js";
import { t, digits } from "../i18n.js";
import { Widget } from "./card.js";
import { monthsBetween } from "./timeline-layout.js";

/** Overdue recalls with real elapsed time. A reminder is queued, never claimed as delivered; the server refuses repeats inside the cooldown. */
const eligible = (r) => r.overdue && r.optedIn;

export function RecallCard() {
  const w = Widget({ id: "recall", title: t("cc2.recall"), ic: icon("recalls"), className: "wg-recall" });
  const canSend = () => app.can("dental.front_desk") || app.can("dental.plan") || app.can("dental.admin");
  const load = (quiet) => w.show(() => get("/v1/recalls"), draw, { quiet });
  const report = (r) => toast(r.queued ? t("cc2.queued") : t(`cc2.why.${r.reason}`), r.queued ? "ok" : "bad");
  function bulk(list, text, sentByHub) {
    const channel = select([["SMS", "SMS"], ["WHATSAPP", "WhatsApp"], ["EMAIL", t("cc2.email")]], "SMS");
    modal({ title: t("cc2.bulkTitle", { n: list.length }), body: h("div", { class: "stack" }, h("p", {}, t("cc2.bulkText")), sentByHub ? h("p", { class: "msg-preview" }, t("cc3.hubWording")) : h("blockquote", { class: "msg-preview" }, h("p", { lang: "ar", dir: "rtl" }, text.ar), h("p", { lang: "en", dir: "ltr" }, text.en)), field(t("cc2.channel"), channel), h("ul", { class: "queue" }, list.map((r) => h("li", {}, r.patientName)))),
      actions: (close) => [h("button", { type: "button", class: "btn ghost", onClick: () => close() }, t("cancel")), h("button", { type: "button", class: "btn", onClick: async (e) => { e.currentTarget.disabled = true; try { const r = await post("/v1/recall-reminders", { recallIds: list.map((x) => x.id), channel: channel.value }); toast(t("cc2.bulkDone", { q: r.queued, s: r.skipped }), r.queued ? "ok" : "bad"); } catch (er) { toast(er.friendly, "bad"); } close(); load(true); } }, t("cc2.sendN", { n: list.length }))] });
  }
  function draw(d) {
    const due = d.recalls.filter((r) => r.overdue); const booked = d.recalls.filter((r) => r.recall.state.state === "BOOKED").length;
    w.sub.textContent = t("cc2.recallSub", { n: due.length, booked });
    if (!due.length) return empty(t("cc2.noOverdue"), null, h("a", { class: "btn ghost sm", href: "#/recalls" }, t("nav.recalls")), "recalls");
    const list = h("ul", { class: "queue recall" }, due.slice(0, 5).map((r) => {
      const since = monthsBetween(r.lastVisitAt, new Date().toISOString()); const late = monthsBetween(`${r.dueOn}T00:00:00Z`, new Date().toISOString());
      const ticks = since === null ? null : h("div", { class: "ticks", role: "img", "aria-label": t("cc2.sinceVisit", { n: since }) }, Array.from({ length: 12 }, (_, i) => h("i", { class: i < since ? "on" : "" })), since > 12 ? h("b", {}, "+") : null);
      const msg = r.lastReminder ? t("cc2.followUpState", { state: t(`cc2.msg.${r.lastReminder.state}`) }) : null;
      return h("li", {}, h("div", { class: "q-main" }, h("a", { href: `#/patients/${encodeURIComponent(r.patientRef)}` }, r.patientName), h("small", { class: "muted" }, [t(`recall.${r.recall.kind}`), t("cc2.dueOn", { date: dOnly(`${r.dueOn}T12:00:00Z`) }), since === null ? t("cc2.noVisitRecord") : null, msg].filter(Boolean).join(" · "))),
        ticks, h("b", { class: "late" }, late ? t("cc2.monthsLate", { n: late }) : t("recalls.overdue")),
        h("div", { class: "row" }, !r.optedIn ? badge(t("recalls.noOptIn"), "warn") : canSend() ? h("button", { type: "button", class: "btn ghost sm", onClick: async (e) => { e.currentTarget.disabled = true; try { report(await post(`/v1/recalls/${encodeURIComponent(r.id)}/remind`, {})); } catch (er) { toast(er.friendly, "bad"); } load(true); } }, t("recalls.remind"), h("span", { class: "sr-only" }, ` ${r.patientName}`)) : null,
          app.can("dental.front_desk") ? h("a", { class: "btn sm", href: `#/schedule?patient=${encodeURIComponent(r.patientRef)}` }, t("schedule.book"), h("span", { class: "sr-only" }, ` ${r.patientName}`)) : null));
    }));
    const can = due.filter(eligible).slice(0, 100);
    return [list, h("div", { class: "row between" }, h("a", { href: "#/recalls" }, due.length > 5 ? t("cc2.more", { n: due.length - 5 }) : t("nav.recalls")), canSend() && can.length ? h("button", { type: "button", class: "btn sm", onClick: () => bulk(can, d.messageText, d.sentByHub) }, t("cc2.remindN", { n: can.length })) : null)];
  }
  return { el: w.el, load: () => load(false), refresh: () => load(true) };
}
