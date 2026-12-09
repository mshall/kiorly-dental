import { app } from "../main.js";
import { h, badge, money, toast, banner, modal, formDialog, uid, table, empty, dOnly } from "../ui.js";
import { get, post, qs } from "../api.js";
import { t, lang, digits } from "../i18n.js";
import { enhanceCards } from "../../kiorly-cards.js";

/**
 * Shared Financial Intelligence and Business Action Center (@kiorex/engines) on the shared card kit. The server computes every figure; this only shows it, with
 * "not available" for what the practice does not record (never zero). Hidden entirely while the flag is off. Estimates and verified value stay apart.
 */
const FLOW = { DETECTED: ["investigate", "dismiss"], INVESTIGATING: ["analyze", "dismiss"], ANALYZED: ["recommend", "dismiss"], RECOMMENDED: ["approve", "dismiss"], APPROVED: ["assign"], ASSIGNED: ["start"], EXECUTING: ["complete"], EXECUTED: ["measure"], MEASURED: ["verify"], VERIFIED: ["reopen"], DISMISSED: ["reopen"] };
const card = (title, ...kids) => h("section", { class: "kc-card kc-static" }, h("h2", { class: "kc-label" }, title), ...kids);
const sub = (text) => h("p", { class: "kc-sub" }, text);
const list = (items) => h("ul", { class: "stack" }, items.map((x) => h("li", {}, x)));

export async function fiSection(host, range) {
  let d; try { d = await get(`/v1/fi/command-center${qs({ ...range, locale: lang() })}`); } catch (e) { if (e.status !== 404) toast(e.friendly, "bad"); return; }
  const cur = d.scope.currency; const s = d.sections; const may = app.can("dental.admin") || app.can("dental.billing.manage");
  const again = () => { host.replaceChildren(); return fiSection(host, range); };
  const amount = (v) => (v === null ? t("fi.na") : money(v, cur));
  const sources = (title, refs) => modal({ title, wide: true, body: table([{ label: t("cc.source"), render: (r) => r.sourceType }, { label: t("cc.record"), render: (r) => r.sourceId }], refs, { caption: title, emptyNode: empty(t("cc.noRows")) }), actions: (close) => [h("button", { class: "btn", onClick: () => close() }, t("close"))] });
  const metric = (m) => card(m.label, h("p", { class: "kc-stat kc-stat--dense" }, amount(m.valueMinor)),
    m.status === "OK" ? h("div", { class: "row" }, badge(m.nature === "ACTUAL" ? t("cc.actual") : t("cc.estimate"), m.nature === "ACTUAL" ? "ok" : "warn"), m.completenessBps < 10000 && m.status === "OK" ? badge(t("fi.partial", { pct: Math.floor(m.completenessBps / 100) }), "warn") : null) : null,
    sub(m.formula), sub(`${t("cc.basis")}: ${m.basis} · ${digits(m.from)} → ${digits(m.to)}${m.freshAsOf ? ` · ${t("cc.asOf")} ${dOnly(m.freshAsOf)}` : ""}`),
    m.sources.length ? h("button", { class: "btn ghost sm", onClick: () => sources(m.label, m.sources) }, `${t("cc.rows")} (${digits(m.sources.length)})`, h("span", { class: "sr-only" }, ` ${m.label}`)) : null);
  const finding = (f) => card(f.title[lang()] ?? f.title.en, h("div", { class: "row" }, badge(f.severity, f.severity === "P1" ? "warn" : ""), f.impact ? badge(`${f.impact.kind === "ESTIMATED" ? t("cc.estimate") : t("fi.exposure")}: ${money(f.impact.amountMinor, cur)}`, "") : null),
    list(f.facts), h("h3", {}, t("fi.causes")), list(f.possibleCauses), h("h3", {}, t("fi.recommended")), list(f.recommendedActions),
    h("button", { class: "btn ghost sm", onClick: () => sources(f.title[lang()] ?? f.title.en, f.evidence) }, t("fi.evidence"), h("span", { class: "sr-only" }, ` ${f.facts[0] ?? ""}`)));

  async function run(a, type) {
    const command = { type };
    const ask = async (fields) => formDialog({ title: t(`fi.do.${type}`), fields, wide: true });
    if (type === "analyze") { const v = await ask([{ name: "facts", label: t("fi.facts"), type: "textarea", required: true, value: a.facts.join("\n") }, { name: "causes", label: t("fi.causes"), type: "textarea", required: true, value: a.possibleCauses.join("\n") }]); if (!v) return; command.facts = v.facts.split("\n").filter(Boolean); command.causes = v.causes.split("\n").filter(Boolean); }
    if (type === "recommend") { const v = await ask([{ name: "recommendation", label: t("fi.recommended"), type: "textarea", required: true }]); if (!v) return; command.recommendation = v.recommendation; }
    if (type === "assign") { const v = await ask([{ name: "assigneeId", label: t("ac.assignee"), required: true, value: app.me.user.id }, { name: "dueAt", label: t("fi.due"), type: "date" }]); if (!v) return; command.assigneeId = v.assigneeId; if (v.dueAt) command.dueAt = v.dueAt; }
    if (type === "measure") { const v = await ask([{ name: "method", label: t("fi.method"), required: true }, { name: "direction", label: t("fi.direction"), type: "select", options: [["INCREASE", t("fi.INCREASE")], ["DECREASE", t("fi.DECREASE")]] }, { name: "baseline", label: t("fi.baseline"), type: "number", required: true }, { name: "observed", label: t("fi.observed"), type: "number", required: true }]); if (!v) return; command.method = v.method; command.direction = v.direction; command.baselineMinor = Math.round(v.baseline * 100); command.observedMinor = Math.round(v.observed * 100); }
    if (type === "dismiss" || type === "reopen") { const v = await ask([{ name: "reason", label: t("reason"), required: true }]); if (!v) return; command.reason = v.reason; }
    try { await post(`/v1/fi/actions/${encodeURIComponent(a.id)}/commands`, { command, expectedVersion: a.version }); toast(t("saved"), "ok"); await again(); } catch (e) { toast(e.friendly, "bad"); }
  }
  const owners = new Map(s.owners.map((o) => [o.actionId, o]));
  const actions = table([{ label: t("ac.problem"), render: (a) => h("div", {}, a.facts[0] ?? a.ruleId, a.recommendation ? h("div", { class: "muted small" }, a.recommendation) : null) },
    { label: t("fi.owner"), render: (a) => h("div", {}, t(`fi.role.${owners.get(a.id)?.ownerRole === "finance" ? "finance" : "manager"}`), h("div", { class: "muted small" }, a.assigneeId ?? "")) },
    { label: t("status"), render: (a) => badge(t(`fi.state.${a.status}`), a.status === "VERIFIED" ? "ok" : "") },
    { label: "", render: (a) => h("div", { class: "row" }, may && (FLOW[a.status] ?? []).map((type) => h("button", { class: "btn ghost sm", onClick: () => run(a, type) }, t(`fi.do.${type}`), h("span", { class: "sr-only" }, ` ${a.facts[0] ?? a.ruleId}`)))) }],
    s.actions, { caption: t("fi.actions"), emptyNode: empty(t("ac.none"), t("fi.noneHint")) });
  const findingList = (items) => (items.length ? h("ul", {}, items.map((f) => h("li", {}, `${f.title[lang()] ?? f.title.en}${f.impact ? ` · ${money(f.impact.amountMinor, cur)}` : ""}`))) : sub(t("fi.noneFound")));
  host.replaceChildren(
    h("h2", {}, t("fi.title")), h("p", { class: "muted" }, t("fi.hint")),
    h("div", { class: "kc-board" }, s.howIsBusiness.map(metric)),
    h("div", { class: "kc-board" },
      card(t("fi.changed"), list(s.whatChanged.map((c) => `${c.label}: ${c.comparable && c.deltaMinor !== null ? `${c.deltaMinor > 0 ? "+" : ""}${money(c.deltaMinor, cur)}` : t("fi.na")}`))),
      card(t("fi.moneyLost"), findingList(s.moneyLost)), card(t("fi.waste"), findingList(s.waste)),
      card(t("fi.value"), h("p", {}, `${t("fi.openEstimated")}: ${money(s.valueDelivered.openEstimatedMinor, cur)}`), h("p", {}, `${t("fi.verified")}: ${money(s.valueDelivered.verifiedRealisedMinor, cur)}`))),
    h("div", { class: "row between" }, h("h2", {}, t("fi.attention")), may ? h("button", { class: "btn noprint", onClick: async () => { try { await post("/v1/fi/detect", { ...range }, { key: uid("fi") }); await again(); } catch (e) { toast(e.friendly, "bad"); } } }, t("fi.record")) : null),
    s.needsAttention.length ? h("div", { class: "kc-board" }, s.needsAttention.map(finding)) : sub(t("fi.noneFound")),
    d.notChecked.length ? banner(`${t("fi.notChecked")}: ${d.notChecked.map((r) => t(`fi.rule.${r}`)).join("، ")}`, "info") : null,
    h("h2", {}, t("fi.actions")), actions);
  enhanceCards(host);
}
