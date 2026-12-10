import { app } from "../main.js";
import { h, badge, empty, icon, dt, banner } from "../ui.js";
import { get } from "../api.js";
import { t, digits } from "../i18n.js";
import { Widget } from "./card.js";

/**
 * Sterilization readiness from recorded cycles and packs. No sterilizer is connected: there is no live phase, no countdown and nothing is ever
 * shown as sterile because time passed. Only a recorded, released cycle makes packs ready.
 */
export function SterilCard() {
  const w = Widget({ id: "sterilization", title: t("cc2.steril"), sub: t("cc2.sterilSub"), ic: icon("steril"), className: "wg-steril" });
  const load = (quiet) => w.show(() => Promise.all([get("/v1/sterilizer-cycles"), get("/v1/packs")]), ([c, p]) => draw(c.cycles, p.packs), { quiet });
  function draw(cycles, packs) {
    const now = Date.now(); const state = (x) => (x.recalled ? "recalled" : x.used ? "used" : Date.parse(x.expiresAt) <= now ? "expired" : x.decision === "RELEASED" ? "ready" : "held");
    const count = packs.reduce((a, x) => ({ ...a, [state(x)]: (a[state(x)] ?? 0) + 1 }), {});
    const latest = [...new Map(cycles.slice().reverse().map((c) => [c.sterilizerId, c])).values()];
    const recalled = cycles.filter((c) => c.status === "RECALLED").length, held = cycles.filter((c) => c.status === "QUARANTINED" || c.status === "FAILED").length;
    const alerts = [recalled ? banner(t("today.recalled", { n: recalled }), "bad") : null, held ? banner(t("today.quarantined", { n: held }), "warn") : null, app.cfg && !app.cfg.sterilization ? banner(t("ster.noPolicy"), "bad") : null];
    const figs = h("div", { class: "st-figs" }, [["ready", t("ster.ready")], ["held", t("cc2.held")], ["expired", t("ster.expired")], ["recalled", t("cd.RECALLED")]].map(([k, l]) => h("div", { class: `st-fig f-${k}` }, h("b", {}, digits(count[k] ?? 0)), h("span", {}, l))));
    const list = latest.length ? h("ul", { class: "st-list" }, latest.slice(0, 4).map((c) => h("li", {}, h("div", {}, h("b", {}, `${c.sterilizerId} #${digits(c.cycleNumber)}`), h("small", {}, `${c.program} · ${digits(c.measured.temperatureC)}°C · ${digits(c.measured.holdMinutes)} ${t("cc2.min")}`), h("small", {}, `${t("cc2.recordedAt", { time: dt(c.at) })} · ${t("ster.bio")}: ${t(`cc2.bi.${c.biologicalIndicator}`)}`)), badge(`${c.status === "RELEASED" ? "✓" : "!"} ${t(`cd.${c.status}`)}`, c.status === "RELEASED" ? "ok" : "bad")))) : empty(t("ster.none"), t("ster.noneHint"), null, "steril");
    return [...alerts, figs, list, h("p", { class: "st-note small" }, t("cc2.manual")), app.can("dental.sterilization.manage") ? h("a", { class: "btn ghost sm", href: "#/sterilization" }, t("nav.sterilization")) : null];
  }
  return { el: w.el, load: () => load(false), refresh: () => load(true) };
}
