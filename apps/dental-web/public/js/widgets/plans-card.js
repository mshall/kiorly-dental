import { app } from "../main.js";
import { h, badge, empty, icon, money, toast } from "../ui.js";
import { get, post } from "../api.js";
import { t, digits } from "../i18n.js";
import { Widget } from "./card.js";

/** Accepted value, where every plan stands and who is still waiting for a decision. Accepted value is not invoiced or paid money. */
const SEG = [["PRESENTED", "waiting"], ["ACCEPTED", "go"], ["IN_PROGRESS", "go"], ["COMPLETED", "done"], ["DECLINED", "lost"]];

export function PlansCard() {
  const w = Widget({ id: "plans", title: t("cc2.plans"), ic: icon("billing"), className: "wg-plans" });
  const canSend = () => app.can("dental.front_desk") || app.can("dental.plan");
  const load = (quiet) => w.show(() => get("/v1/dashboard/plans"), draw, { quiet });
  function draw(d) {
    const group = (g) => SEG.filter((s) => s[1] === g).reduce((a, [k]) => a + (d.counts[k] ?? 0), 0);
    const groups = [["waiting", t("cc2.seg.waiting")], ["go", t("cc2.seg.go")], ["done", t("cc2.seg.done")], ["lost", t("cc2.seg.lost")]].map(([g, l]) => ({ g, l, n: group(g) }));
    const total = groups.reduce((a, x) => a + x.n, 0);
    w.sub.textContent = t("cc2.plansSub", { n: total });
    const head = d.accepted ? h("p", { class: "wg-big" }, h("b", {}, money(d.accepted.totalMinor, d.accepted.currency)), h("span", {}, t("cc2.acceptedValue", { n: d.accepted.plans })),
      d.accepted.estimated ? h("small", { class: "muted" }, t("cc2.estimated", { n: d.accepted.estimated })) : null, d.accepted.unknown ? h("small", { class: "muted" }, t("cc2.unknownValue", { n: d.accepted.unknown })) : null) : null;
    if (!total) return [head, empty(t("cc2.noPlans"), null, null, "billing")];
    const bar = h("div", { class: "segbar", role: "img", "aria-label": groups.map((x) => `${x.l}: ${digits(x.n)}`).join(", ") }, groups.filter((x) => x.n).map((x) => { const s = h("i", { class: `sg-${x.g}` }); s.style.flexGrow = String(x.n); return s; }));
    const legend = h("ul", { class: "segkey" }, groups.map((x) => h("li", {}, h("i", { class: `sg-${x.g}`, "aria-hidden": "true" }), `${x.l} ${digits(x.n)}`)));
    const queue = d.waiting.length ? h("ul", { class: "queue" }, d.waiting.slice(0, 4).map((p) => h("li", {},
      h("div", { class: "q-main" }, h("a", { href: `#/patients/${encodeURIComponent(p.patientRef)}/plans` }, p.patientName), h("small", { class: "muted" }, [t("cc2.items", { n: p.items }), p.lastFollowUp ? t("cc2.followUpState", { state: t(`cc2.msg.${p.lastFollowUp.state}`) }) : null].filter(Boolean).join(" · "))),
      p.valueMinor !== undefined ? h("b", {}, p.valueMinor === null ? t("cc.unknown") : money(p.valueMinor, p.currency)) : null,
      !p.optedIn ? badge(t("recalls.noOptIn"), "warn") : canSend() ? h("button", { type: "button", class: "btn ghost sm", onClick: async (e) => { e.currentTarget.disabled = true; try { const r = await post(`/v1/plans/${encodeURIComponent(p.planId)}/follow-up`, {}); toast(r.queued ? t("cc2.queued") : t(`cc2.why.${r.reason}`), r.queued ? "ok" : "bad"); } catch (er) { toast(er.friendly, "bad"); } load(true); } }, t("cc2.followUp"), h("span", { class: "sr-only" }, ` ${p.patientName}`)) : null))) : h("p", { class: "muted" }, t("cc2.nobodyWaiting"));
    return [head, bar, legend, queue, d.waitingTotal > 4 ? h("p", { class: "muted small" }, t("cc2.more", { n: d.waitingTotal - 4 })) : null];
  }
  return { el: w.el, load: () => load(false), refresh: () => load(true) };
}
