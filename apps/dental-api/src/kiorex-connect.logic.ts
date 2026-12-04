/** Kiorly Dental — Connect to Kiorex (ADR-040 Mode B). Pure step model; shared kinds with Clinic/Pharmacy/Lab/Radiology. */
export type ConnectStatus = "STANDALONE" | "CONSENTED" | "REQUESTED" | "CHANGES_REQUESTED" | "REJECTED" | "APPROVED" | "PAUSED";
export type StepStatus = "done" | "action_needed" | "waiting_kiorex" | "blocked";
export interface ConnectStep { key: string; status: StepStatus; optional?: boolean; link?: string; detail?: Record<string, unknown> }

export interface DentalConnectFacts {
  status: ConnectStatus;
  chairs: number;
  pricedProcedures: number;
  licenceRecorded: boolean;
  termsAccepted: boolean;
  payoutLabel: boolean;
  liveOnKiorex: boolean;
}

export function computeDentalSteps(f: DentalConnectFacts): ConnectStep[] {
  const s: ConnectStep[] = [];
  s.push({ key: "chairs", status: f.chairs > 0 ? "done" : "action_needed", link: "/settings", detail: { chairs: f.chairs } });
  s.push({ key: "fee_schedule", status: f.pricedProcedures > 0 ? "done" : "action_needed", link: "/fees", detail: { priced: f.pricedProcedures } });
  s.push({ key: "licence", status: f.licenceRecorded ? "done" : "action_needed", link: "/settings", detail: {} });
  s.push({ key: "payout", status: f.payoutLabel ? "done" : "action_needed", detail: {} });
  s.push({ key: "terms", status: f.termsAccepted ? "done" : "action_needed", detail: {} });
  const prereq = s.every((x) => x.status === "done");
  const requested: StepStatus = f.status === "APPROVED" ? "done" : ["REQUESTED", "PAUSED"].includes(f.status) ? "waiting_kiorex" : prereq ? "action_needed" : "blocked";
  s.push({ key: "request", status: f.status === "CHANGES_REQUESTED" || f.status === "REJECTED" ? (prereq ? "action_needed" : "blocked") : requested, detail: { connectStatus: f.status } });
  s.push({ key: "live", status: f.status === "APPROVED" && f.liveOnKiorex ? "done" : "blocked", detail: {} });
  return s;
}

export const progressPct = (steps: ConnectStep[]) => {
  const req = steps.filter((s) => !s.optional);
  return Math.round((req.filter((s) => s.status === "done").length / req.length) * 100);
};

export const canRequest = (steps: ConnectStep[], status: ConnectStatus) =>
  (status === "CONSENTED" || status === "CHANGES_REQUESTED" || status === "REJECTED") &&
  steps.filter((s) => !s.optional && !["request", "live"].includes(s.key)).every((s) => s.status === "done");
