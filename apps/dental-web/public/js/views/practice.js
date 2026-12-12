import { route, app } from "../main.js";
import { h, mount, tabs, table, badge, dOnly, download, empty, toast, formDialog, banner } from "../ui.js";
import { get, post, put, api } from "../api.js";
import { t, digits } from "../i18n.js";

/** Practice hub (wave 2): unscheduled treatment (D03), key figures with CSV (S09), stock (S10), waitlist (S02), data requests and retention (S19). */
const TABS = [["worklist", "dental.view"], ["kpis", "dental.admin"], ["inventory", "dental.view"], ["waitlist", "dental.view"], ["reviews", "dental.admin"], ["dsr", "dental.admin"]];
route("practice", async (main, parts) => {
  const mine = TABS.filter(([, p]) => app.can(p)).map(([k]) => k); const cur = mine.includes(parts[0]) ? parts[0] : mine[0];
  const host = h("div", { role: "tabpanel", "aria-labelledby": `tab-${cur}` });
  main.append(h("div", { class: "page-head" }, h("h1", {}, t("nav.practice"))), tabs(mine.map((k) => [k, t(`px.${k}`)]), cur, (k) => { location.hash = `#/practice/${k}`; }), host);
  const off = (flag) => !app.flag(flag) && banner(t("px.flagOff"), "warn");
  if (cur === "worklist") await mount(host, () => get("/v1/worklists/unscheduled"), (r) => h("div", { class: "stack" },
    table([{ label: t("patient"), render: (x) => h("a", { href: `#/patients/${encodeURIComponent(x.patientRef)}` }, x.patientName ?? x.patientRef) }, { label: t("px.item"), render: (x) => `${x.procedureCode ?? ""}${""}` }, { label: t("px.waiting"), num: true, render: (x) => (x.daysWaiting === null ? "—" : digits(x.daysWaiting)) }, { label: t("px.accepted"), render: (x) => (x.acceptedAt ? dOnly(x.acceptedAt) : "—") }],
      r.items ?? [], { caption: t("px.worklist"), emptyNode: empty(t("px.worklistEmpty"), null, null, "schedule") })));
  if (cur === "kpis") await mount(host, () => get("/v1/analytics/kpis?by=resourceRef"), (r) => h("div", { class: "stack" }, off("dental.analytics"),
    h("div", { class: "row" }, h("button", { class: "btn ghost", onClick: async () => { try { const res = await api("GET", "/v1/analytics/kpis?by=resourceRef&format=csv", undefined, { raw: true }); download("dental-kpis.csv", await res.text()); } catch (e) { toast(e.friendly, "bad"); } } }, t("px.csv")), h("button", { class: "btn ghost", onClick: async () => { try { const res = await api("GET", "/v1/analytics/kpis?by=resourceRef&format=xlsx", undefined, { raw: true }); const a = h("a", { href: URL.createObjectURL(await res.blob()), download: "dental-kpis.xlsx" }); document.body.append(a); a.click(); a.remove(); } catch (e) { toast(e.friendly, "bad"); } } }, t("px.xlsx"))),
    table([{ label: t("px.kpi"), render: (x) => x.label?.[document.documentElement.lang] ?? x.id }, { label: t("px.group"), render: (x) => x.group }, { label: t("px.num"), num: true, render: (x) => `${digits(x.numerator)} / ${digits(x.denominator)}` }, { label: t("px.valueCol"), num: true, render: (x) => (x.value === null ? "—" : digits(x.value)) }], r.kpis, { caption: t("px.kpis") })));
  if (cur === "inventory") await mount(host, () => get("/v1/inventory"), (r, again) => h("div", { class: "stack" }, off("dental.inventory"),
    app.can("dental.admin") && h("div", { class: "row" }, h("button", { class: "btn", onClick: async () => { const v = await formDialog({ title: t("px.addItem"), fields: [{ name: "sku", label: t("px.sku"), required: true }, { name: "name", label: t("px.name"), required: true }, { name: "min", label: t("px.min"), type: "number" }] }); if (!v) return; try { await post("/v1/inventory/items", { sku: v.sku, name: v.name, min: Number(v.min || 0), max: 0 }); again(); } catch (e) { toast(e.friendly, "bad"); } } }, t("px.addItem"))),
    table([{ label: t("px.name"), render: (x) => x.name }, { label: t("px.onHand"), num: true, render: (x) => digits(x.onHand) }, { label: t("px.min"), num: true, render: (x) => digits(x.min) }, { label: "", render: (x) => (x.onHand <= x.min ? badge(t("px.reorder"), "warn") : null) }], r.items, { caption: t("px.inventory") }),
    r.nearExpiry.length ? banner(`${t("px.nearExpiry")}: ${digits(r.nearExpiry.length)}`, "warn") : null));
  if (cur === "waitlist") await mount(host, () => get("/v1/waitlist"), (r) => h("div", { class: "stack" }, off("dental.waitlist"),
    table([{ label: t("patient"), render: (x) => x.patientRef }, { label: t("px.service"), render: (x) => x.serviceRef }, { label: t("px.priority"), render: (x) => badge(t(`px.pr.${x.priority}`), x.priority === "URGENT" ? "bad" : "") }, { label: t("px.joined"), render: (x) => dOnly(x.joinedAt) }], r.entries, { caption: t("px.waitlist") })));
  // S08: patients' Kiorly reviews of this practice; the manager replies once per review (editable). Kiorly filters the text; nothing is stored here.
  if (cur === "reviews") await mount(host, () => get("/v1/reviews"), (r, again) => h("div", { class: "stack" }, off("dental.feedback"),
    !r.configured ? banner(t("rv.notConfigured"), "info") : !r.items.length ? empty(t("rv.none"), null, null, "reports") :
    h("ul", { class: "list stack" }, r.items.map((it) => { const ta = h("textarea", { rows: "3", maxlength: "1000", "aria-label": `${t("rv.reply")}: ${it.author ?? t("rv.anonymous")}` }); ta.value = it.reply?.text ?? "";
      return h("li", { class: "card stack" }, h("div", { class: "row between" }, h("b", {}, `${"★".repeat(Math.round(it.overall))}${"☆".repeat(5 - Math.round(it.overall))}`, h("span", { class: "sr-only" }, ` ${digits(it.overall)} / ${digits(5)}`)), h("span", { class: "muted" }, dOnly(it.createdAt))),
        it.comment ? h("p", {}, it.comment) : h("p", { class: "muted" }, it.commentPending ? t("rv.pending") : t("rv.noComment")),
        it.reply && h("p", { class: "hint" }, `${t("rv.replied")} ${dOnly(it.reply.at)}`),
        h("div", { class: "form stack" }, ta, h("button", { class: "btn sm", onClick: async () => { try { await put(`/v1/reviews/${encodeURIComponent(it.id)}/reply`, { text: ta.value.trim() }); toast(t("rv.saved"), "ok"); again(); } catch (e) { toast(e.friendly, "bad"); } } }, it.reply ? t("rv.update") : t("rv.reply")))); }))));
  if (cur === "dsr") await mount(host, () => get("/v1/retention/review"), (r) => h("div", { class: "stack" }, off("dental.data_requests"),
    banner(r.counselPeriodsConfigured ? t("px.retentionSet") : t("px.retentionNone"), r.counselPeriodsConfigured ? "info" : "warn"), h("p", { class: "muted" }, t("px.dsrHint"))));
});
