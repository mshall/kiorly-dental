import { route, app } from "../main.js";
import { h, mount, table, badge, empty, field, input, money, dOnly, toast, banner, modal, formDialog, uid, stateBadge, dl } from "../ui.js";
import { get, post, qs } from "../api.js";
import { t, lang, digits } from "../i18n.js";
import { fiSection } from "./fi.js";

/** Executive Command Center and Financial Intelligence: every figure shows its formula, basis, currency, period, source and freshness, and opens into its rows. */
const iso = (d) => d.toISOString().slice(0, 10);
const loc = (o) => o?.[lang()] ?? o?.en ?? "";
const fmt = (m, cur) => (m.value === null ? "—" : m.unit === "MONEY" ? money(m.value, cur) : m.unit === "PERCENT" ? `${digits(m.value)}%` : digits(m.value));

route("command", async (main) => {
  const from = input({ type: "date", value: iso(new Date(Date.now() - 30 * 864e5)) }), to = input({ type: "date", value: iso(new Date()) }); const host = h("div"), fiHost = h("div", { class: "stack" });
  main.append(h("div", { class: "page-head" }, h("h1", {}, t("nav.command")), h("div", { class: "row noprint" }, field(t("from"), from), field(t("to"), to), h("button", { class: "btn", onClick: () => load() }, t("reports.run")))), h("p", { class: "muted" }, t("cc.hint")), host, fiHost);
  const range = () => qs({ from: from.value, to: to.value });
  async function drill(m) {
    const d = await get(`/v1/command-center/metrics/${m.id}${range()}`).catch((e) => { toast(e.friendly, "bad"); return null; }); if (!d) return;
    const amount = d.metric.unit === "MONEY";
    modal({ title: loc(d.metric.label), wide: true, body: h("div", { class: "stack" }, h("p", { class: "muted" }, loc(d.metric.formula)),
      table([{ label: t("cc.record"), render: (r) => (r.patientRef ? h("a", { href: `#/patients/${encodeURIComponent(r.patientRef)}` }, r.label) : r.label) }, { label: t("date"), render: (r) => (r.at ? dOnly(r.at) : "—") },
        { label: amount ? t("total") : t("cc.value"), num: true, render: (r) => (amount ? (r.amountMinor === null ? t("cc.unknown") : money(r.amountMinor, d.currency)) : r.value === null || r.value === undefined ? "—" : digits(r.value)) }], d.rows, { caption: loc(d.metric.label), emptyNode: empty(t("cc.noRows"), null, null, "reports") }),
      d.truncated ? banner(t("cc.truncated"), "warn") : null), actions: (close) => [h("button", { class: "btn", onClick: () => close() }, t("close"))] });
  }
  function card(m, d) {
    return h("div", { class: "card stack" }, h("div", { class: "row between" }, h("h2", {}, loc(m.label)), badge(m.estimated ? t("cc.estimate") : t("cc.actual"), m.estimated ? "warn" : "ok")),
      h("p", { class: "stat" }, h("b", {}, fmt(m, d.currency))),
      m.completenessBps !== undefined && m.completenessBps < 10000 ? banner(t("cc.completeness", { pct: Math.floor(m.completenessBps / 100) }), "warn") : null,
      m.id === "ar.outstanding" && m.extra?.ageing ? dl(Object.entries(m.extra.ageing).map(([k, v]) => [t(`age.${k}`), money(v, d.currency)])) : null,
      h("p", { class: "muted small" }, loc(m.formula)), h("p", { class: "muted small" }, `${t("cc.basis")}: ${t(`basis.${m.basis}`)} · ${t("cc.source")}: ${m.source} · ${d.currency}`),
      h("button", { class: "btn ghost sm", onClick: () => drill(m) }, `${t("cc.rows")} (${digits(m.rowCount)})`, h("span", { class: "sr-only" }, ` ${loc(m.label)}`)));
  }
  function load() {
    fiHost.replaceChildren(); fiSection(fiHost, { from: from.value, to: to.value });
    return mount(host, () => get(`/v1/command-center${range()}`), (d) => h("div", { class: "stack" },
      h("p", { class: "muted small", role: "status" }, `${t("cc.asOf")} ${dOnly(d.asOf)} · ${t("cc.live")} · ${t("cc.period")} ${digits(d.period.from)} → ${digits(d.period.to)}`),
      d.excludedCurrencies.length ? banner(`${t("cc.otherCurrency")}: ${d.excludedCurrencies.join(", ")}`, "warn") : null,
      h("div", { class: "grid g2" }, d.metrics.map((m) => card(m, d))),
      h("div", { class: "card" }, h("h2", {}, t("cc.profitability")), table([{ label: t("plans.procedure"), render: (p) => (lang() === "ar" ? p.nameAr : p.nameEn) }, { label: t("cc.count"), num: true, render: (p) => digits(p.count) }, { label: t("reports.invoiced"), num: true, render: (p) => money(p.revenueMinor, d.currency) },
        { label: t("cc.knownCost"), num: true, render: (p) => (p.unknownLines === p.count ? t("cc.unknown") : money(p.knownCostMinor, d.currency)) }, { label: t("cc.margin"), num: true, render: (p) => (p.marginMinor === null ? t("cc.unknown") : `${money(p.marginMinor, d.currency)}${p.unknownLines ? " *" : ""}`) }], d.profitability, { caption: t("cc.profitability"), emptyNode: empty(t("cc.noRows"), null, null, "reports") }),
        h("p", { class: "muted small" }, t("cc.marginNote")))));
  }
  load();
});

const FLOW = { DETECTED: ["ASSIGNED", "DISMISSED"], UNDER_REVIEW: ["ASSIGNED", "DISMISSED"], ASSIGNED: ["IN_PROGRESS", "DISMISSED"], IN_PROGRESS: ["COMPLETED", "DISMISSED"], REOPENED: ["ASSIGNED"], DISMISSED: ["REOPENED"] };
const SEV = { P0: "bad", P1: "warn", P2: "" };

route("actions", async (main) => {
  const host = h("div"); const scan = h("button", { class: "btn", onClick: async () => { try { await post("/v1/actions/scan", {}); load(); } catch (e) { toast(e.friendly, "bad"); } } }, t("ac.scan"));
  main.append(h("div", { class: "page-head" }, h("h1", {}, t("nav.actions")), (app.can("dental.admin") || app.can("dental.front_desk") || app.can("dental.billing.manage")) && h("div", { class: "row noprint" }, scan)), h("p", { class: "muted" }, t("ac.hint")), host);
  async function move(a, toState) {
    const body = { actionId: a.id, to: toState, expectedRev: a.rev };
    if (toState === "ASSIGNED") { const v = await formDialog({ title: t("ac.assign"), fields: [{ name: "assignedTo", label: t("ac.assignee"), required: true, value: app.me.user.id }] }); if (!v) return; body.assignedTo = v.assignedTo; }
    if (toState === "COMPLETED" || toState === "DISMISSED") { const v = await formDialog({ title: t(`state.${toState}`), fields: [{ name: "note", label: t(toState === "DISMISSED" ? "reason" : "ac.whatDone"), required: true }] }); if (!v) return; body.note = v.note; }
    try { await post("/v1/actions/move", body); toast(t("saved"), "ok"); load(); } catch (e) { toast(e.friendly, "bad"); }
  }
  const detail = (a) => Object.entries(a.evidence ?? {}).filter(([k]) => k !== "note" && k !== "lotId").map(([k, v]) => `${t(`ev.${k}`)}: ${digits(v)}`).join(" · ");
  const load = () => mount(host, () => get("/v1/actions"), (r) => {
    const open = r.actions.filter((a) => !["VERIFIED", "DISMISSED"].includes(a.status));
    return table([{ label: t("ac.severity"), render: (a) => badge(a.severity, SEV[a.severity]) },
      { label: t("ac.problem"), render: (a) => h("div", {}, h("b", {}, t(`rule.${a.rule}`)), h("div", { class: "muted small" }, detail(a)), a.patientRef ? h("a", { class: "small", href: `#/patients/${encodeURIComponent(a.patientRef)}` }, a.patientRef) : null) },
      { label: t("cc.impact"), num: true, render: (a) => (a.impactMinor === null ? "—" : money(a.impactMinor, a.currency)) }, { label: t("status"), render: (a) => h("div", {}, stateBadge(a.status, { DETECTED: "warn", REOPENED: "bad", VERIFIED: "ok", DISMISSED: "" }), a.assignedTo ? h("div", { class: "muted small" }, a.assignedTo) : null) },
      { label: "", render: (a) => h("div", { class: "row" }, (FLOW[a.status] ?? []).map((s) => h("button", { class: "btn ghost sm", onClick: () => move(a, s) }, t(`ac.to.${s}`), h("span", { class: "sr-only" }, ` ${t(`rule.${a.rule}`)}`)))) }], open, { caption: t("nav.actions"), emptyNode: empty(t("ac.none"), t("ac.noneHint"), null, "reports") });
  });
  load();
});

route("materials", async (main) => {
  const host = h("div");
  main.append(h("div", { class: "page-head" }, h("h1", {}, t("nav.materials")), (app.can("dental.admin") || app.can("dental.assist")) && h("button", { class: "btn", onClick: add }, t("mt.receive"))), h("p", { class: "muted" }, t("mt.hint")), host);
  async function add() {
    const v = await formDialog({ title: t("mt.receive"), wide: true, fields: [{ name: "kind", label: t("mt.kind"), type: "select", options: ["RESTORATIVE", "IMPLANT", "GRAFT", "ANAESTHETIC", "CEMENT", "PROSTHETIC", "OTHER"].map((k) => [k, t(`mk.${k}`)]) }, { name: "name", label: t("px.name"), required: true }, { name: "manufacturer", label: t("specialty.maker"), required: true }, { name: "reference", label: t("specialty.reference"), required: true }, { name: "lot", label: t("specialty.lot"), required: true }, { name: "expiry", label: t("mt.expiry"), type: "date" }, { name: "qty", label: t("mt.qty"), type: "number", required: true }, { name: "cost", label: t("mt.unitCost"), type: "number", hint: t("mt.costHint") }] });
    if (!v) return; try { await post("/v1/material-lots", { lotId: uid("lot"), kind: v.kind, name: v.name, manufacturer: v.manufacturer, reference: v.reference, lot: v.lot, ...(v.expiry ? { expiry: v.expiry } : {}), qty: Number(v.qty), ...(v.cost ? { unitCostMinor: Math.round(Number(v.cost) * 100) } : {}) }); toast(t("saved"), "ok"); load(); } catch (e) { toast(e.friendly, "bad"); }
  }
  async function trace(l) {
    const d = await get(`/v1/material-lots/${l.id}/trace`).catch((e) => { toast(e.friendly, "bad"); return null; }); if (!d) return;
    modal({ title: `${t("mt.trace")} ${l.name} · ${l.lot}`, wide: true, body: table([{ label: t("patient"), render: (u) => h("a", { href: `#/patients/${encodeURIComponent(u.patientRef)}` }, u.patientName) }, { label: t("patient.phone"), render: (u) => u.phone ?? "—" }, { label: t("chart.tooth"), render: (u) => (u.tooth ? digits(u.tooth) : "—") }, { label: t("date"), render: (u) => dOnly(u.usedAt) }, { label: t("mt.qty"), num: true, render: (u) => digits(u.qty) }], d.uses, { caption: t("mt.trace"), emptyNode: empty(t("mt.unused"), null, null, "empty") }), actions: (c) => [h("button", { class: "btn", onClick: () => c() }, t("close"))] });
  }
  async function recall(l) {
    const v = await formDialog({ title: t("mt.recall"), intro: t("mt.recallHint"), fields: [{ name: "reason", label: t("reason"), required: true }] }); if (!v) return;
    try { await post(`/v1/material-lots/${l.id}/recall`, { reason: v.reason, expectedRev: l.rev }); toast(t("saved"), "ok"); load(); } catch (e) { toast(e.friendly, "bad"); }
  }
  const load = () => mount(host, () => get("/v1/material-lots"), (r) => table([
    { label: t("px.name"), render: (l) => h("div", {}, l.name, h("div", { class: "muted small" }, `${l.manufacturer} · ${l.reference} · ${l.lot}`)) }, { label: t("mt.kind"), render: (l) => t(`mk.${l.kind}`) },
    { label: t("mt.expiry"), render: (l) => (l.expiry ? dOnly(l.expiry) : "—") }, { label: t("mt.remaining"), num: true, render: (l) => `${digits(l.qtyRemaining)} / ${digits(l.qtyReceived)}` },
    { label: t("status"), render: (l) => (l.status === "RECALLED" ? badge(t("state.RECALLED"), "bad") : l.expired ? badge(t("mt.expired"), "bad") : badge(t("mt.active"), "ok")) },
    { label: "", render: (l) => h("div", { class: "row" }, (app.can("dental.admin") || app.can("dental.treat")) && h("button", { class: "btn ghost sm", onClick: () => trace(l) }, t("mt.trace")), l.status === "ACTIVE" && app.can("dental.admin") && h("button", { class: "btn ghost sm", onClick: () => recall(l) }, t("mt.recall"))) }],
    r.lots, { caption: t("nav.materials"), emptyNode: empty(t("mt.none"), t("mt.noneHint"), null, "empty") }));
  load();
});
