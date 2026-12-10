import { app } from "../main.js";
import { h, badge, empty, icon, dt, banner, toast, tOnly } from "../ui.js";
import { get, post } from "../api.js";
import { t, digits } from "../i18n.js";
import { Widget } from "./card.js";

/**
 * Sterilization readiness from recorded cycles and packs. No sterilizer is connected: there is no live phase, no countdown and nothing is ever
 * shown as sterile because time passed. Only a recorded, released cycle makes packs ready.
 */
export function SterilCard() {
  const w = Widget({ id: "sterilization", title: t("cc2.steril"), sub: t("cc2.sterilSub"), ic: icon("steril"), className: "wg-steril" });
  const load = (quiet) => w.show(() => Promise.all([get("/v1/sterilizer-cycles"), get("/v1/packs"), get("/v1/sterilizer-loads"), get("/v1/sterilizer-devices")]), ([c, p, l, dev]) => draw(c.cycles, p.packs, l.loads, dev), { quiet });
  const manage = () => app.can("dental.sterilization.manage");
  const unload = (c) => async (e) => { e.currentTarget.disabled = true; try { await post(`/v1/sterilizer-cycles/${encodeURIComponent(c.id)}/unload`, {}); toast(t("saved"), "ok"); } catch (er) { toast(er.friendly, "bad"); } load(true); };
  function draw(cycles, packs, loads, dev) {
    const now = Date.now(); const state = (x) => (x.recalled ? "recalled" : x.used ? "used" : Date.parse(x.expiresAt) <= now ? "expired" : x.decision === "RELEASED" ? "ready" : "held");
    const count = packs.reduce((a, x) => ({ ...a, [state(x)]: (a[state(x)] ?? 0) + 1 }), {});
    const latest = [...new Map(cycles.slice().reverse().map((c) => [c.sterilizerId, c])).values()];
    const recalled = cycles.filter((c) => c.status === "RECALLED").length, held = cycles.filter((c) => c.status === "QUARANTINED" || c.status === "FAILED").length;
    const alerts = [recalled ? banner(t("today.recalled", { n: recalled }), "bad") : null, held ? banner(t("today.quarantined", { n: held }), "warn") : null, app.cfg && !app.cfg.sterilization ? banner(t("ster.noPolicy"), "bad") : null];
    const figs = h("div", { class: "st-figs" }, [["ready", t("ster.ready")], ["held", t("cc2.held")], ["expired", t("ster.expired")], ["recalled", t("cd.RECALLED")]].map(([k, l]) => h("div", { class: `st-fig f-${k}` }, h("b", {}, digits(count[k] ?? 0)), h("span", {}, l))));
    const list = latest.length ? h("ul", { class: "st-list" }, latest.slice(0, 4).map((c) => h("li", {}, h("div", {}, h("b", {}, `${c.sterilizerId} #${digits(c.cycleNumber)}`), h("small", {}, `${c.program} · ${digits(c.measured.temperatureC)}°C · ${digits(c.measured.holdMinutes)} ${t("cc2.min")}`), h("small", {}, `${t("cc2.recordedAt", { time: dt(c.at) })} · ${t("ster.bio")}: ${t(`cc2.bi.${c.biologicalIndicator}`)}`)), h("div", { class: "st-act" }, badge(`${c.status === "RELEASED" ? "✓" : "!"} ${t(`cd.${c.status}`)}`, c.status === "RELEASED" ? "ok" : "bad"),
      c.unloadedAt ? h("small", {}, t("cc3.unloadedAt", { time: tOnly(c.unloadedAt) })) : manage() ? h("button", { type: "button", class: "btn ghost sm", onClick: unload(c) }, t("cc3.unload"), h("span", { class: "sr-only" }, ` ${c.sterilizerId} #${digits(c.cycleNumber)}`)) : h("small", {}, t("cc3.notUnloaded")))))) : empty(t("ster.none"), t("ster.noneHint"), null, "steril");
    const running = loads.length ? h("ul", { class: "st-list" }, loads.map((r) => h("li", {}, h("div", {}, h("b", {}, `${r.sterilizerId} #${digits(r.cycleNumber)}`), h("small", {}, `${r.program} · ${t("cc3.startedAt", { time: dt(r.startedAt) })}`)), badge(t("cc3.running"), "warn")))) : null;
    const devices = dev.configured ? h("p", { class: "small st-note" }, dev.unavailable || !dev.devices.length ? t("cc3.deviceNone") : dev.devices.map((v) => `${v.sterilizerId}: ${v.stale ? t("cc3.deviceStale") : v.phase}`).join(" · "), " ", t("cc3.deviceNote")) : null;
    return [...alerts, figs, running, devices, list, dev.configured ? null : h("p", { class: "st-note small" }, t("cc2.manual")), app.can("dental.sterilization.manage") ? h("a", { class: "btn ghost sm", href: "#/sterilization" }, t("nav.sterilization")) : null];
  }
  return { el: w.el, load: () => load(false), refresh: () => load(true) };
}
