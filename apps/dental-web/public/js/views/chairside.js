import { app, route } from "../main.js";
import { h, mount, table, badge, empty, toast, banner, formDialog, stateBadge, money, uid, dOnly } from "../ui.js";
import { get, post } from "../api.js";
import { t, lang, digits } from "../i18n.js";
import { toothLabel } from "../odontogram.js";

const nameOf = (cat, code) => { const p = cat.procedures.find((x) => x.code === code); return (lang() === "ar" ? p?.nameAr : p?.nameEn) ?? code; };
const live = (p) => !["CANCELLED", "SUPERSEDED", "DECLINED", "COMPLETED"].includes(p.plan.clinical.state);

/** Chairside: what the dentist needs while the patient is in the chair, on one screen: alerts (page header), chart state, accepted work, consent and materials. */
export async function chairsideTab({ ref, summary: s, patient, reload }) {
  const [{ plans }, cat, mats, stock] = await Promise.all([get(`/v1/patients/${encodeURIComponent(ref)}/plans`), get("/v1/catalog/procedures"), get(`/v1/patients/${encodeURIComponent(ref)}/materials`), get("/v1/material-lots")]);
  const act = (fn) => async () => { try { await fn(); toast(t("saved"), "ok"); reload(); } catch (e) { toast(e.friendly, "bad"); } };
  const todo = plans.filter(live).filter((p) => ["ACCEPTED", "IN_PROGRESS"].includes(p.plan.clinical.state)).flatMap((p) => p.plan.items.filter((i) => ["PLANNED", "IN_PROGRESS"].includes(i.status)).map((i) => ({ p, i })));
  async function useMaterial(p, i) {
    const usable = stock.lots.filter((l) => l.status === "ACTIVE" && !l.expired && l.qtyRemaining > 0);
    if (!usable.length) { toast(t("mt.noUsable"), "bad"); return; }
    const v = await formDialog({ title: t("mt.use"), fields: [{ name: "lotId", label: t("mt.lot"), type: "select", options: usable.map((l) => [l.id, `${l.name} · ${l.lot} (${l.qtyRemaining})`]) }, { name: "qty", label: t("mt.qty"), type: "number", value: "1", required: true }] });
    if (!v) return; await act(() => post("/v1/material-usages", { usageId: uid("use"), lotId: v.lotId, patientRef: ref, planId: p.id, itemId: i.id, qty: Number(v.qty) }))();
  }
  const work = table([
    { label: t("plans.procedure"), render: ({ i }) => `${nameOf(cat, i.procedureCode)}${i.tooth ? ` · ${toothLabel(app.cat, i.tooth, app.numbering)}` : ""}` },
    { label: t("plans.sessions"), num: true, render: ({ i }) => `${digits(i.sessionsDone)} / ${digits(i.sessionsPlanned)}` },
    { label: t("tab.consents"), render: ({ p, i }) => (i.consentRef ? badge(t("plans.consented"), "ok") : cat.procedures.find((x) => x.code === i.procedureCode)?.requiresConsent ? badge(t("cs.noConsent"), "warn") : badge(t("cs.planConsent"), "ok")) },
    { label: "", render: ({ p, i }) => h("div", { class: "row" },
      app.can("dental.treat") && h("button", { class: "btn sm", onClick: act(() => post(`/v1/plans/${p.id}/items/${i.id}/session`, { expectedRev: p.rev })) }, t("plans.completeSession"), h("span", { class: "sr-only" }, ` ${nameOf(cat, i.procedureCode)}`)),
      (app.can("dental.treat") || app.can("dental.assist")) && h("button", { class: "btn ghost sm", onClick: () => useMaterial(p, i) }, t("mt.use"), h("span", { class: "sr-only" }, ` ${nameOf(cat, i.procedureCode)}`))) },
  ], todo, { caption: t("cs.work"), emptyNode: empty(t("cs.nothing"), t("cs.nothingHint"), h("a", { class: "btn ghost", href: `#/patients/${encodeURIComponent(ref)}/plans` }, t("tab.plans")), "schedule") });
  const latest = s.latestExam;
  return h("div", { class: "stack" },
    h("div", { class: "grid g2" },
      h("div", { class: "card stack" }, h("h2", {}, t("tab.chart")), latest ? h("p", {}, `${t("version")} ${digits(latest.version)} `, stateBadge(latest.status)) : h("p", { class: "muted" }, t("overview.noExam")), h("a", { class: "btn ghost sm", href: `#/patients/${encodeURIComponent(ref)}/chart` }, t("cs.openChart"))),
      h("div", { class: "card stack" }, h("h2", {}, t("tab.perio")), s.latestPerio ? h("p", {}, `${t("version")} ${digits(s.latestPerio.version)} `, stateBadge(s.latestPerio.status)) : h("p", { class: "muted" }, t("overview.noPerio")), h("a", { class: "btn ghost sm", href: `#/patients/${encodeURIComponent(ref)}/perio` }, t("cs.openPerio")))),
    h("div", { class: "card stack" }, h("h2", {}, t("cs.work")), work),
    h("div", { class: "card stack" }, h("h2", {}, t("cs.materials")), table([
      { label: t("px.name"), render: (u) => h("div", {}, u.name, h("div", { class: "muted small" }, `${u.manufacturer} · ${u.lot}`)) }, { label: t("chart.tooth"), render: (u) => (u.tooth ? digits(u.tooth) : "—") }, { label: t("date"), render: (u) => dOnly(u.usedAt) },
      { label: t("status"), render: (u) => (u.recalled ? badge(t("state.RECALLED"), "bad") : badge(t("mt.active"), "ok")) }], mats.uses, { caption: t("cs.materials"), emptyNode: h("p", { class: "muted" }, t("cs.noMaterials")) })));
}

/** Patient presentation: the plan in plain words, shown to the patient. No internal notes, no history; money only from a quotation or marked as an estimate. */
route("present", async (main, [planId]) => {
  const host = h("div", { class: "stack" }); main.append(host);
  await mount(host, async () => {
    const plan = await get(`/v1/plans/${encodeURIComponent(planId)}`);
    const [cat, q, est] = await Promise.all([get("/v1/catalog/procedures"), get(`/v1/plans/${encodeURIComponent(planId)}/quotations`), post(`/v1/plans/${encodeURIComponent(planId)}/estimate`, {}, { key: crypto.randomUUID() }).catch(() => null)]);
    return { plan: plan.plan, cat, quote: q.quotations.find((x) => ["ISSUED", "ACCEPTED"].includes(x.status) && !x.planChanged && !x.expired) ?? null, est };
  }, ({ plan, cat, quote, est }) => {
    const items = plan.items.filter((i) => i.status !== "CANCELLED"); const priceOf = (i) => quote?.lines.find((l) => l.itemId === i.id)?.totalMinor;
    const phases = Object.entries(Object.groupBy(items, (i) => i.phase)); const cur = quote?.currency ?? est?.currency ?? cat.currency;
    return h("div", { class: "stack" },
      h("div", { class: "page-head" }, h("h1", {}, t("pr.title")), h("div", { class: "row noprint" }, h("a", { class: "btn ghost sm", href: `#/patients/${encodeURIComponent(plan.patientRef)}/plans` }, t("back")), h("button", { class: "btn ghost sm", onClick: () => window.print() }, t("pr.print")))),
      h("p", {}, t("pr.intro")),
      ...phases.map(([ph, its]) => h("div", { class: "card stack" }, h("h2", {}, `${t("pr.step")} ${digits(ph)}`), h("ul", { class: "list stack" }, its.map((i) => h("li", { class: "item" },
        h("div", {}, h("b", {}, nameOf(cat, i.procedureCode)), i.tooth ? h("div", { class: "muted small" }, `${t("chart.tooth")}: ${toothLabel(app.cat, i.tooth, app.numbering)}`) : null, h("div", { class: "muted small" }, `${digits(i.sessionsPlanned)} ${t("plans.sessions")}${i.status === "DONE" ? ` · ${t("state.DONE")}` : ""}`)),
        h("b", {}, priceOf(i) !== undefined ? money(priceOf(i), cur) : ""))))),),
      h("div", { class: "card stack" }, h("h2", {}, t("total")), quote ? h("p", { class: "stat" }, h("b", {}, money(quote.totalMinor, cur)), h("span", {}, `${t("pr.quotedUntil")} ${dOnly(quote.validUntil)}`))
        : est && est.complete ? h("p", { class: "stat" }, h("b", {}, money(est.totalMinor, cur)), h("span", {}, t("pr.estimateOnly"))) : h("p", { class: "muted" }, t("pr.noPrice"))),
      banner(t("pr.consentNote"), "info"));
  });
});
