import { app } from "../main.js";
import { h, badge, empty, icon, tOnly, dOnly, toast, stateBadge } from "../ui.js";
import { get, post } from "../api.js";
import { t, lang, digits } from "../i18n.js";
import { Odontogram, findingsTable, toothLabel, summarise } from "../odontogram.js";
import { Widget } from "./card.js";
import { movable, moveDialog } from "./move.js";

/** The selected visit's patient: safety alerts, the chart with this visit's teeth, the real treatment steps and the next visit. Read-only here; editing is in the chart. */
const NEXT = { BOOKED: [["confirm", "ap.confirm"], ["check_in", "ap.checkIn"]], CONFIRMED: [["check_in", "ap.checkIn"]], CHECKED_IN: [["seat", "ap.seat"]], IN_CHAIR: [["complete", "ap.complete"]] };
const clinical = () => app.can("dental.chart") || app.can("dental.treat") || app.can("dental.assist");

export function PatientCard({ onChanged, chairs }) {
  const w = Widget({ id: "patient", title: t("cc2.patient"), ic: icon("patients"), className: "wg-patient" });
  let shown = null;
  function clear_() { shown = null; w.reset(); w.sub.textContent = t("cc2.noSelection"); w.body.append(empty(t("cc2.pick"), t("cc2.pickHint"), null, "patients")); }

  async function show(a, chairName, quiet = false) {
    if (!a) return clear_();
    shown = `${a.id}:${a.rev}`;
    w.sub.textContent = a.state === "IN_CHAIR" ? t("cc2.inChairNow", { chair: chairName }) : t("cc2.selectedVisit", { chair: chairName, time: tOnly(a.start) });
    const ref = encodeURIComponent(a.patientRef);
    await w.show(async () => {
      const [s, plans] = await Promise.all([get(`/v1/patients/${ref}/summary`), get(`/v1/patients/${ref}/plans`)]);
      const [exam, cat] = await Promise.all([clinical() && s.latestExam ? get(`/v1/exams/${s.latestExam.id}`) : null, get("/v1/catalog/procedures")]);
      return { s, plans: plans.plans, exam, cat };
    }, ({ s, plans, exam, cat }) => draw(a, s, plans, exam, cat), { quiet });
  }

  function draw(a, s, plans, exam, cat) {
    const p = s.patient; const ref = encodeURIComponent(p.patientRef);
    const procName = (c) => { const x = cat.procedures.find((q) => q.code === c); return (lang() === "ar" ? x?.nameAr : x?.nameEn) ?? c; };
    const alerts = p.alerts.length ? h("div", { class: "alerts", role: "group", "aria-label": t("patient.alerts") }, p.alerts.map((al) => badge(`${t(`alert.${al.kind.toLowerCase()}`)}: ${al.text}`, al.kind === "ALLERGY" || al.kind === "ANTICOAGULANT" ? "bad" : "warn"))) : null;
    const noAllergy = p.alerts.some((al) => al.kind === "ALLERGY") ? null : h("p", { class: "muted small" }, t("cc2.noAllergyRecord"));
    const next = s.upcoming.find((u) => u.id !== a.id && u.start > a.start);
    const who = h("div", { class: "pt-who" }, h("span", { class: "pt-initials", "aria-hidden": "true" }, (p.profile?.fullName ?? p.patientRef).trim().slice(0, 1)),
      h("div", {}, h("h3", {}, p.profile?.fullName ?? p.patientRef), h("div", { class: "muted small" }, `${p.patientRef} · ${p.dobPrecision === "DAY" ? "" : "≈ "}${digits(p.age)} ${t("patient.years")}`)),
      h("div", { class: "pt-next" }, h("span", { class: "muted small" }, t("cc2.nextVisit")), h("b", {}, next ? `${dOnly(next.start)} · ${tOnly(next.start)}` : t("cc2.none"))));
    // this visit's items; without a linked plan, the live plan of the patient
    const live = plans.filter((x) => !["CANCELLED", "SUPERSEDED", "DECLINED"].includes(x.plan.clinical.state));
    const visitPlan = live.find((x) => a.teeth.length && x.plan.items.some((i) => a.teeth.includes(i.tooth))) ?? live.find((x) => ["ACCEPTED", "IN_PROGRESS"].includes(x.plan.clinical.state)) ?? null;
    let chart = null; const detail = h("p", { class: "pt-tooth muted small", role: "status" }, "");
    if (clinical()) {
      if (!exam) chart = h("p", { class: "muted" }, t("overview.noExam"));
      else {
        const pick = (fdi) => { detail.replaceChildren(`${toothLabel(app.cat, fdi, app.numbering)}: ${summarise(app.cat, fdi, exam.findings[String(fdi)] ?? [])} `, h("a", { href: `#/patients/${ref}/chart?tooth=${fdi}` }, t("cc2.openTooth"))); odo.set({ selected: fdi }); };
        const odo = Odontogram({ cat: app.cat, dentition: exam.dentition ?? "PERMANENT", numbering: app.numbering, findings: exam.findings, marks: a.teeth, readOnly: true, onTooth: pick });
        chart = h("div", { class: "pt-chart" }, h("div", { class: "odo-scroll", tabindex: "0", role: "region", "aria-label": t("chart.title") }, odo.el), detail, findingsTable(app.cat, exam.findings, app.numbering), h("p", { class: "muted small" }, `${t("version")} ${digits(exam.version)} · ${t(`state.${exam.status}`)}${a.teeth.length ? ` · ${t("cc2.todayTeeth", { teeth: a.teeth.map((n) => toothLabel(app.cat, n, app.numbering)).join(", ") })}` : ""}`));
      }
    }
    const steps = clinical() && visitPlan ? h("div", {}, h("h4", {}, t("cc2.steps")), h("ol", { class: "steps" }, visitPlan.plan.items.filter((i) => i.status !== "CANCELLED").map((i) => h("li", { class: `step st-${i.status}` }, h("span", { class: "step-mark", "aria-hidden": "true" }, i.status === "DONE" ? "✓" : i.status === "IN_PROGRESS" ? "◐" : "○"), h("span", {}, `${procName(i.procedureCode)}${i.tooth ? ` · ${toothLabel(app.cat, i.tooth, app.numbering)}` : ""}`), h("span", { class: "muted small" }, `${t(`state.${i.status}`)} · ${digits(i.sessionsDone)}/${digits(i.sessionsPlanned)}`))))) : null;
    const canMove = app.can("dental.front_desk") || app.can("dental.assist") || app.can("dental.plan");
    const actions = h("div", { class: "row noprint" }, canMove ? (NEXT[a.state] ?? []).filter(([e]) => e !== "complete" || app.can("dental.plan") || app.can("dental.treat")).map(([e, l]) => h("button", { type: "button", class: "btn sm", onClick: async (ev) => { ev.currentTarget.disabled = true; try { await post(`/v1/appointments/${encodeURIComponent(a.id)}/events/${e}`, { expectedRev: a.rev }); toast(t("saved"), "ok"); } catch (er) { toast(er.friendly, "bad"); } onChanged(); } }, t(l))) : null,
      movable(a) ? h("button", { type: "button", class: "btn ghost sm", onClick: () => moveDialog(a, chairs(), onChanged) }, t("cal.move")) : null,
      h("a", { class: "btn ghost sm", href: `#/patients/${ref}` }, t("patients.open")), clinical() ? h("a", { class: "btn ghost sm", href: `#/patients/${ref}/chart` }, t("cs.openChart")) : null);
    return [who, h("div", { class: "row" }, stateBadge(a.state), h("span", { class: "muted small" }, a.reason)), alerts, noAllergy, chart, steps, actions].filter(Boolean);
  }
  return { el: w.el, show, clear: clear_, get key() { return shown; } };
}
