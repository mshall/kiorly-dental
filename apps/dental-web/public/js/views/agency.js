import { route } from "../main.js";
import { h, mount, table, empty, stateBadge, toast, formDialog, confirmDialog, banner, dt } from "../ui.js";
import { get, post } from "../api.js";
import { t } from "../i18n.js";

route("agency", async (main) => {
  const host = h("div");
  main.append(h("div", { class: "page-head" }, h("h1", {}, t("nav.agency"))), h("p", { class: "muted" }, t("agency.hint")), host);
  const ar = document.documentElement.lang === "ar";
  const send = async (r, body) => { try { await post(`/v1/agency-requests/${encodeURIComponent(r.id)}/response`, body); toast(t("agency.sent"), "ok"); } catch (e) { toast(e.friendly, "bad"); } load(); };
  const accept = async (r) => {
    const v = await formDialog({ title: t("agency.accept"), intro: t("agency.acceptHint"), submitLabel: t("agency.accept"), fields: [{ name: "scheduledAt", label: t("agency.when"), type: "datetime-local" }] });
    if (v) send(r, { status: "ACCEPTED", ...(v.scheduledAt ? { scheduledAt: new Date(v.scheduledAt).toISOString() } : {}) });
  };
  const decline = async (r) => { if (await confirmDialog({ title: t("agency.decline"), text: t("agency.declineText"), tone: "bad", confirmLabel: t("agency.decline") })) send(r, { status: "DECLINED" }); };
  const load = () => mount(host, () => get("/v1/agency-requests"), (d) => h("div", { class: "stack" }, !d.configured && banner(t("agency.notConfigured"), "warn"), table([
    { label: t("patient"), render: (r) => h("bdi", {}, r.patientName ?? "—") },
    { label: t("agency.from"), render: (r) => h("div", {}, h("bdi", {}, (ar ? r.agency?.nameAr : r.agency?.nameEn) ?? "—"), r.agency?.supportContact ? h("div", { class: "muted" }, h("bdi", { dir: "ltr" }, r.agency.supportContact)) : null) },
    { label: t("agency.service"), render: (r) => t(`agency.service.${r.service}`) },
    { label: t("agency.preferred"), render: (r) => r.scheduledAt ? dt(r.scheduledAt) : r.preferredAt ? dt(r.preferredAt) : "—" },
    { label: t("status"), render: (r) => stateBadge(r.status) },
    { label: "", render: (r) => h("div", { class: "row" }, r.status === "REQUESTED" ? [h("button", { class: "btn sm", onClick: () => accept(r) }, t("agency.accept")), h("button", { class: "btn ghost sm", onClick: () => decline(r) }, t("agency.decline"))] : h("button", { class: "btn sm", onClick: () => send(r, { status: "COMPLETED" }) }, t("agency.complete"))) },
  ], d.items, { emptyNode: empty(t("agency.none"), t("agency.noneHint"), null, "recalls") })));
  load();
});
