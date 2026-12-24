import { route, app } from "../main.js";
import { h, clear, empty } from "../ui.js";
import { t, lang } from "../i18n.js";
import { personasForMe } from "../help-personas.js";

// Help: the in-app KFB guides. The articles are bundled by tools/guides/bundle.mjs (guides.json) with the pinned @kiorly/ui-components guide model; this screen is the
// framework-free twin of its GuideViewer (same markup and `.kui-guides*` classes, same model functions). Loaded on demand: none of it is in the initial page.
const base = (f) => new URL(`../../guides/${f}`, import.meta.url).href;
let loaded;
function load() {
  loaded ??= Promise.all([import("../../guides/guides-core.js"), fetch(base("guides.json"), { credentials: "same-origin" }).then((r) => { if (!r.ok) throw Object.assign(new Error("guides"), { status: r.status }); return r.json(); })]).then(([model, data]) => {
    if (!document.getElementById("guidesCss")) document.head.append(h("link", { id: "guidesCss", rel: "stylesheet", href: base("guides.css") }));
    return { model, guides: data.guides };
  }).catch((e) => { loaded = undefined; throw e; });
  return loaded;
}

/** The viewer, drawn into `host`. Exported for the browser tests; `me` is the bootstrap answer. */
export function guideViewer({ model: M, guides, locale, personas }) {
  const mine = M.guidesForPersonas(guides, personas);
  const search = h("input", { type: "search", class: "kui-guides__search", placeholder: t("help.search"), "aria-label": t("help.search"), autocomplete: "off" });
  const count = h("p", { class: "kui-guides__count", role: "status" }); const list = h("div", { class: "kui-guides__list" }); const none = h("p", { class: "kui-guides__empty" });
  const item = (g) => {
    const picked = M.guideBlockFor(g, locale); if (!picked) return null; const { block, usedLocale } = picked; const href = M.safeDeepLink(g.deepLink);
    const badges = h("div", { class: "kui-guides__badges" });
    if (M.isGuideUnreviewed(block)) badges.append(h("span", { class: "kui-guides__badge", "data-kind": "draft" }, t("help.draft")));
    if (usedLocale !== locale) badges.append(h("span", { class: "kui-guides__badge", "data-kind": "fallback" }, t("help.fallback")));
    if ((g.gates ?? []).length > 0) badges.append(h("span", { class: "kui-guides__badge", "data-kind": "gated" }, t("help.needsFeature")));
    const steps = h("ol", { class: "kui-guides__steps" }, block.steps.map((s) => h("li", {}, M.inlineSegments(s.text).map((x) => (x.bold ? h("strong", {}, x.text) : h("span", {}, x.text)))))); // step conditions (perm:/state: tokens) stay hidden until readable labels exist (describeGuideCondition); raw tokens are never shown
    return h("details", { class: "kui-guides__item", "data-guide": g.guideId }, h("summary", { class: "kui-guides__summary" }, block.title),
      h("div", { class: "kui-guides__body", dir: M.isRtlGuideLocale(usedLocale) ? "rtl" : "ltr", lang: usedLocale }, badges, steps, href ? h("div", { class: "kui-guides__link" }, h("a", { href: `#${href}` }, t("help.open"))) : null));
  };
  const draw = () => {
    const shown = M.searchGuides(mine, search.value, locale); count.textContent = t("help.results", { n: shown.length }); none.textContent = shown.length === 0 ? t("help.empty") : ""; none.hidden = shown.length > 0;
    list.replaceChildren(...shown.map(item).filter(Boolean));
  };
  search.addEventListener("input", draw); draw();
  return h("section", { class: "kui-guides", "data-testid": "kui-guides" }, h("p", { class: "kui-guides__subtitle" }, t("help.subtitle")), search, count, none, list);
}

route("help", async (main) => {
  const { model, guides } = await load(); const locale = model.toGuideLocale(lang());
  main.append(h("div", { class: "page-head" }, h("h1", {}, t("nav.help"))));
  const personas = personasForMe({ user: app.me?.user, permissions: app.me?.permissions });
  if (model.guidesForPersonas(guides, personas).length === 0) { main.append(empty(t("help.none"))); return; }
  main.append(guideViewer({ model, guides, locale, personas }));
});
