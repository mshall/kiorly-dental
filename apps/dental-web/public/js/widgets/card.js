import { h, clear, skeleton, errorState, domId } from "../ui.js";

/** A dashboard widget shell: icon well, title, subtitle, tools and a body with its own loading, error (with retry) and content states. */
export function Widget({ id, title, sub, ic, tools, className = "" }) {
  const hid = domId("wg"); const body = h("div", { class: "wg-body" }); const subEl = h("p", { class: "wg-sub" }, sub ?? "");
  const el = h("section", { class: `wg ${className}`, "data-widget": id, "aria-labelledby": hid },
    h("header", { class: "wg-head" }, h("span", { class: "wg-ic", "aria-hidden": "true" }, ic), h("div", { class: "wg-title" }, h("h2", { id: hid }, title), subEl), tools ? h("div", { class: "wg-tools noprint" }, tools) : null), body);
  let seq = 0;
  /** Loads then draws. A slower, older load never overwrites a newer one (so one patient's data never appears under another). */
  async function show(load, draw, { quiet = false } = {}) {
    const mine = ++seq; if (!quiet) clear(body).append(skeleton(3));
    try { const data = await load(); if (mine !== seq) return; const out = draw(data); clear(body).append(...[out].flat().filter(Boolean)); }
    catch (e) { if (mine !== seq || e?.status === 401) return; clear(body).append(errorState(e, () => show(load, draw))); }
  }
  return { el, body, sub: subEl, show, reset: () => { seq++; clear(body); } };
}
