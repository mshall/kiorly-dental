import { safetyRules } from "@kiorex/engines";
import { DomainError } from "@kiorly/vertical-framework";
import { GateError, arr, ident, oneOf, str } from "./core.ts";
import type { Ctx, Op, Rec } from "./core.ts";
import type { Tx } from "./db.ts";
import { audit } from "./db.ts";
import { vr } from "./vrecords.ts";

/**
 * E22 clinical safety on the shared engine (@kiorex/engines safetyRules): versioned rule sets with clinical approval (maker-checker), checked before a
 * prescription and before a treatment session. NO rule set ships: until a dental lead authors rules and another verified clinician approves them, nothing is
 * blocked or alerted (a draft never fires). Rules match tokens built from the patient's record and the planned action:
 *   allergy:<name>  condition:<name>  medication:<name>  anticoagulant  drug:<name>  procedure:<code>
 * INTERACTION rules pair two tokens (e.g. allergy:penicillin with drug:amoxicillin); ALLERGY and DOSE rules fire on one token. BLOCK refuses the action
 * (SAFETY_BLOCK with the rule ids), WARN and INFO are returned as alerts. The newest approved version of a rule retires the older ones.
 */
const norm = (s: string) => s.trim().toLowerCase().replace(/\s+/g, " ").slice(0, 80);
type StoredRule = safetyRules.Rule;

async function book(c: Tx, orgId: string): Promise<safetyRules.RuleBook> {
  const b = new safetyRules.RuleBook();
  const rows = (await c.query("select data from vertical_records where org_id=$1 and kind='safety_rule' order by data->>'id', (data->>'version')::int", [orgId])).rows.map((r) => r.data as StoredRule);
  for (const r of rows) { b.draft({ id: r.id, kind: r.kind, a: r.a, ...(r.b ? { b: r.b } : {}), severity: r.severity, author: r.author }); if (r.state === "APPROVED" || r.state === "RETIRED") b.approve(r.id, r.version, r.approver!, true, r.approvedAt ?? 0); }
  return b;
}
/** The patient's tokens plus the action's: what the rules are checked against. */
async function tokens(c: Tx, orgId: string, patientRef: string, action: { drugs?: string[]; procedures?: string[] }): Promise<string[]> {
  const p = (await c.query("select profile from patients where org_id=$1 and patient_ref=$2", [orgId, patientRef])).rows[0]?.profile as Rec | undefined;
  const out = [...(p?.allergies ?? []).map((a: string) => `allergy:${norm(a)}`), ...(p?.conditions ?? []).map((a: string) => `condition:${norm(a)}`), ...(p?.medications ?? []).map((a: string) => `medication:${norm(a)}`), ...(p?.anticoagulant ? ["anticoagulant"] : []),
    ...(action.drugs ?? []).map((d) => `drug:${norm(d)}`), ...(action.procedures ?? []).map((pc) => `procedure:${pc.trim()}`)];
  return [...new Set(out)];
}
/** The alerts for a patient and a planned action (approved rules only). */
export async function safetyAlerts(c: Tx, orgId: string, patientRef: string, action: { drugs?: string[]; procedures?: string[] }) {
  const b = await book(c, orgId); return b.check(await tokens(c, orgId, patientRef, action)).map((h) => ({ ruleId: h.ruleId, version: h.version, severity: h.severity }));
}
/** Called before a prescription or a treatment session: an approved BLOCK rule that matches refuses the action. */
export async function enforceSafety(x: Ctx, patientRef: string, action: { drugs?: string[]; procedures?: string[] }) {
  const alerts = await safetyAlerts(x.c, x.orgId, patientRef, action); const block = alerts.filter((a) => a.severity === "BLOCK");
  if (block.length) { await audit(x.c, x.orgId, x.p.userId, "SAFETY_BLOCKED", "patient", patientRef.slice(0, 8), { rules: block.map((a) => `${a.ruleId}@${a.version}`) });
    throw new GateError("SAFETY_BLOCK", "an approved clinical safety rule refuses this for this patient; review the patient's record", { rules: block.map((a) => `${a.ruleId}@${a.version}`) }); }
  return alerts;
}

export function safetyApi(op: Op) {
  const draft = op({ name: "safety-rule-draft", perm: ["dental.admin"], write: true, entity: "safety-rule" }, async (x, i: Rec) => {
    const b = await book(x.c, x.orgId); const kind = oneOf(i.kind, "kind", ["INTERACTION", "ALLERGY", "DOSE"]) as StoredRule["kind"];
    const tok = (v: unknown, f: string) => { const t = norm(str(v, f, 90)); if (!/^(allergy|condition|medication|drug|procedure):.+$|^anticoagulant$/.test(t) && !/^procedure:/.test(t)) throw new DomainError("BAD_REQUEST", `${f} must be a token such as allergy:penicillin, drug:amoxicillin, procedure:KD-EXTRACT or anticoagulant`); return t.startsWith("procedure:") ? `procedure:${String(v).trim().slice(10)}` : t; };
    const a = tok(i.a, "a"); const bTok = i.b !== undefined ? tok(i.b, "b") : undefined; if (kind === "INTERACTION" && !bTok) throw new DomainError("BAD_REQUEST", "an interaction pairs two tokens (a and b)");
    const r = b.draft({ id: ident(i.ruleId, "ruleId"), kind, a, ...(bTok ? { b: bTok } : {}), severity: oneOf(i.severity, "severity", ["INFO", "WARN", "BLOCK"]) as StoredRule["severity"], author: x.p.userId });
    await vr.put(x, "safety_rule", `${r.id}@${r.version}`, r, { state: r.state }); return r;
  });
  /** Clinical approval (maker-checker): a verified clinician (signing role, verified credential) other than the author. */
  const approve = op({ name: "safety-rule-approve", perm: ["dental.sign"], write: true, entity: "safety-rule" }, async (x, i: Rec) => {
    const id = ident(i.ruleId, "ruleId"), version = Number(i.version); const rec = await vr.get(x.c, x.orgId, "safety_rule", `${id}@${version}`, true); const r = rec.data as StoredRule;
    if (r.author === x.p.userId) throw new DomainError("MAKER_CANNOT_CHECK", "the author of a rule cannot approve it");
    if (x.p.credentialStatus !== "VERIFIED") throw new DomainError("CLINICAL_APPROVER_REQUIRED", "approving a clinical rule needs a verified clinical credential");
    const b = await book(x.c, x.orgId); let out: StoredRule;
    try { out = b.approve(id, version, x.p.userId, true, Date.parse(x.now)); } catch (e) { throw new DomainError("INVALID_TRANSITION", (e as Error).message); }
    await vr.update(x, "safety_rule", `${id}@${version}`, out, { state: "APPROVED" });
    for (const o of (await x.c.query("select id, data from vertical_records where org_id=$1 and kind='safety_rule' and data->>'id'=$2 and (data->>'version')::int < $3 and state='APPROVED'", [x.orgId, id, version])).rows)
      await vr.update(x, "safety_rule", String(o.id), { ...o.data, state: "RETIRED" }, { state: "RETIRED" });
    await audit(x.c, x.orgId, x.p.userId, "SAFETY_RULE_APPROVED", "safety_rule", `${id}@${version}`, { severity: r.severity });
    return out;
  });
  const list = op({ name: "safety-rule-list", perm: ["dental.view"] }, async (x) => ({ rules: (await vr.list(x.c, x.orgId, "safety_rule")).map((r) => r.data) }));
  const check = op({ name: "safety-check", perm: ["dental.view"] }, async (x, i: Rec) => {
    const patientRef = ident(i.patientRef, "patientRef"); const alerts = await safetyAlerts(x.c, x.orgId, patientRef, { drugs: arr<string>(i.drugs ?? [], "drugs"), procedures: arr<string>(i.procedures ?? [], "procedures") });
    const approved = Number((await x.c.query("select count(*)::int n from vertical_records where org_id=$1 and kind='safety_rule' and state='APPROVED'", [x.orgId])).rows[0].n);
    return { alerts, ruleSet: { approvedRules: approved, note: approved ? "Approved clinical rules apply." : "No clinical rule set is approved for this practice yet: no automatic safety alerts. Check the patient's record yourself." } };
  });
  return { safetyRuleDraft: draft, safetyRuleApprove: approve, safetyRuleList: list, safetyCheck: check };
}
