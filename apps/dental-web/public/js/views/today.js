import { route, app } from "../main.js";
import { h, mount, money, banner, dt, modal, checkbox, toast } from "../ui.js";
import { get, put } from "../api.js";
import { t, digits } from "../i18n.js";
import { ScheduleCard } from "../widgets/schedule-card.js";
import { PatientCard } from "../widgets/patient-card.js";
import { PlansCard } from "../widgets/plans-card.js";
import { SterilCard } from "../widgets/steril-card.js";
import { RecallCard } from "../widgets/recall-card.js";
import { loadPremium } from "../premium.js";

/**
 * The Dental Clinical Command Center: chair schedule and the selected patient, then treatment plans, sterilization and recall.
 * Which cards a person gets, and their order, follows their permissions; safety banners are not part of any card and cannot be removed.
 */
const may = (...p) => p.some((x) => app.can(x));
const WIDGETS = [
  { id: "plans", make: PlansCard, when: () => may("dental.billing.view", "dental.admin", "dental.plan") },
  { id: "sterilization", make: SterilCard, when: () => may("dental.sterilization.manage", "dental.assist", "dental.admin") },
  { id: "recall", make: RecallCard, when: () => may("dental.front_desk", "dental.admin") },
];
const REFRESH_MS = 60_000;

route("today", async (main) => {
  const root = h("div", { class: "cc" }); const strip = h("div"); const asOf = h("p", { class: "muted small", role: "status" });
  const tools = h("div", { class: "row noprint" }, may("dental.front_desk") ? h("a", { class: "btn ghost", href: "#/practice/waitlist" }, t("cc2.waitlist")) : null, may("dental.front_desk") ? h("a", { class: "btn ghost", href: "#/patients/new" }, t("patients.new")) : null, may("dental.front_desk") ? h("a", { class: "btn", href: "#/schedule" }, t("schedule.book")) : null);
  main.append(h("div", { class: "page-head" }, h("div", {}, h("h1", {}, t("cc2.title")), asOf), tools), root);
  // optional private skin; without it the cards keep the shared look
  loadPremium("ivory", "/app/premium/").then((m) => m?.mount(root));

  let selected = null, data = null;
  const chairName = (a) => data?.chairs.find((c) => c.id === a.chairId)?.label ?? a.chairId;
  const patient = PatientCard({ onChanged: () => refresh(), chairs: () => data?.chairs ?? [] });
  const schedule = ScheduleCard({
    onSelect: (a) => { selected = a.id; patient.show(a, chairName(a)); },
    onData: (d) => {
      data = d; asOf.textContent = t("cc2.asOf", { time: dt(d.now) });
      const current = selected ? d.appointments.find((a) => a.id === selected) : null;
      if (selected && !current) { selected = null; schedule.select(null); patient.clear(); }
      else if (current && patient.key !== `${current.id}:${current.rev}`) patient.show(current, chairName(current), true);
      else if (!selected && patient.key === null) { // first load only: the one patient in a chair, if there is exactly one
        const seated = d.appointments.filter((a) => a.state === "IN_CHAIR");
        if (seated.length === 1) { selected = seated[0].id; schedule.select(selected); patient.show(seated[0], chairName(seated[0])); } else patient.clear();
      }
    },
  });
  // the person's own order and hidden cards, over the role's default; permissions still decide what exists, and banners are not cards
  const order = may("dental.sterilization.manage") && !may("dental.front_desk") ? ["sterilization", "plans", "recall"] : ["plans", "sterilization", "recall"];
  const allowed = order.filter((id) => WIDGETS.find((x) => x.id === id).when());
  let layout = { order: [], hidden: [] }; try { layout = await get("/v1/me/layout"); } catch { /* the role default */ }
  const arranged = () => [...layout.order.filter((id) => allowed.includes(id)), ...allowed.filter((id) => !layout.order.includes(id))];
  const made = new Map(); const row = h("div", { class: "cc-cards" });
  const cards = () => arranged().filter((id) => !layout.hidden.includes(id)).map((id) => { if (!made.has(id)) { const c = WIDGETS.find((x) => x.id === id).make(); made.set(id, c); c.load(); } return made.get(id); });
  const arrange = () => row.replaceChildren(...cards().map((c) => c.el));
  function customize() {
    let ids = arranged(); const hidden = new Set(layout.hidden); const list = h("ul", { class: "queue" });
    const draw = (focus) => {
      list.replaceChildren(...ids.map((id, i) => {
        const cb = checkbox(t(`cc3.card.${id}`)); const box = cb.querySelector("input"); box.checked = !hidden.has(id); box.addEventListener("change", () => (box.checked ? hidden.delete(id) : hidden.add(id)));
        const move = (d, key) => h("button", { type: "button", class: "btn ghost sm", "data-k": `${key}-${id}`, disabled: i + d < 0 || i + d >= ids.length, "aria-label": `${t(`cc3.${key}`)}: ${t(`cc3.card.${id}`)}`, onClick: () => { ids.splice(i, 1); ids.splice(i + d, 0, id); draw(`${key}-${id}`); } }, d < 0 ? "↑" : "↓");
        return h("li", {}, cb, h("div", { class: "row" }, move(-1, "up"), move(1, "down")));
      }));
      if (focus) list.querySelector(`[data-k="${focus}"]:not([disabled])`)?.focus();
    };
    draw();
    const save = async (next, close) => { try { layout = await put("/v1/me/layout", next); toast(t("saved"), "ok"); } catch (e) { toast(e.friendly, "bad"); return; } close(); arrange(); };
    modal({ title: t("cc3.customize"), body: h("div", { class: "stack" }, h("p", { class: "muted" }, t("cc3.customizeHint")), list),
      actions: (close) => [h("button", { type: "button", class: "btn ghost", onClick: () => save({ order: [], hidden: [] }, close) }, t("cc3.reset")), h("button", { type: "button", class: "btn ghost", onClick: () => close() }, t("cancel")), h("button", { type: "button", class: "btn", onClick: () => save({ order: ids, hidden: ids.filter((id) => hidden.has(id)) }, close) }, t("save"))] });
  }
  if (allowed.length) tools.prepend(h("button", { type: "button", class: "btn ghost", onClick: customize }, t("cc3.customize")));
  const clinicalFirst = may("dental.chart", "dental.treat", "dental.assist");
  root.append(strip, h("div", { class: `cc-top${clinicalFirst ? "" : " wide-schedule"}` }, schedule.el, patient.el), row);

  const loadStrip = () => mount(strip, () => get("/v1/dashboard"), (d) => {
    const stat = (n, label, alert) => h("div", { class: `stat${alert ? " alert" : ""}` }, h("b", {}, n), h("span", {}, label));
    return h("div", { class: "stack" }, d.sterilization.recalled ? banner(t("today.recalled", { n: d.sterilization.recalled }), "bad", h("a", { href: "#/sterilization" }, t("open"))) : null,
      d.sterilization.quarantined ? banner(t("today.quarantined", { n: d.sterilization.quarantined }), "warn", h("a", { href: "#/sterilization" }, t("open"))) : null,
      h("div", { class: "grid g4 cc-strip" }, stat(digits(d.appointments.total ?? 0), t("today.visits")), stat(digits(d.appointments.waiting ?? 0), t("today.waiting")), stat(digits(d.lab.overdue), t("today.labOverdue"), d.lab.overdue > 0),
        app.can("dental.billing.view") ? stat(money(d.billing.outstandingMinor), t("today.outstanding")) : stat(digits(d.recalls.overdue), t("today.recallsOverdue"), d.recalls.overdue > 0)));
  });
  const refresh = () => { schedule.refresh(); for (const c of cards()) c.refresh(); loadStrip(); };
  arrange();
  await Promise.all([schedule.load(), loadStrip()]);
  // data is re-read, never extrapolated; the timer ends with the page and pauses while the tab is hidden
  const timer = setInterval(() => { if (!root.isConnected) return clearInterval(timer); if (!document.hidden && !document.querySelector("#modal .modal") && !root.contains(document.activeElement)) schedule.refresh(); }, REFRESH_MS);
});
