import type { fiCommandCenter } from "@kiorex/engines";

/**
 * The command center's figures are computed over every record; only the LISTS in the answer are cut to a first page, each with its true total, so the
 * response does not grow with the practice. The rest is read page by page. Nothing is dropped from a figure.
 */
export const PAGE = { sources: 50, findings: 50, evidence: 50, actions: 100 } as const;
type Center = fiCommandCenter.CommandCenter;
const CLOSED = new Set(["VERIFIED", "DISMISSED"]);
const finding = <F extends { evidence: unknown[] }>(f: F) => ({ ...f, evidence: f.evidence.slice(0, PAGE.evidence), evidenceCount: f.evidence.length });
/** Open actions first, so a page of closed history never hides one that is waiting. The order is otherwise the store's. */
const openFirst = <A extends { status: string }>(list: A[]) => [...list.filter((a) => !CLOSED.has(a.status)), ...list.filter((a) => CLOSED.has(a.status))];
const trimAction = <A extends { evidence: unknown[] }>(a: A) => ({ ...a, evidence: a.evidence.slice(0, PAGE.evidence), evidenceCount: a.evidence.length });

export function firstPage(center: Center) {
  const s = center.sections;
  const actions = openFirst(s.actions).slice(0, PAGE.actions); const shown = new Set(actions.map((a) => a.id));
  const trimEvidence = <E extends { sources: unknown[] }>(e: E) => ({ ...e, sources: e.sources.slice(0, PAGE.evidence), sourceCount: e.sources.length });
  return {
    ...center,
    sections: {
      ...s,
      howIsBusiness: s.howIsBusiness.map((m) => ({ ...m, sources: m.sources.slice(0, PAGE.sources), sourceCount: m.sources.length })),
      moneyLost: s.moneyLost.slice(0, PAGE.findings).map(finding),
      waste: s.waste.slice(0, PAGE.findings).map(finding),
      needsAttention: s.needsAttention.slice(0, PAGE.findings).map(finding),
      evidence: s.evidence.slice(0, PAGE.findings).map(trimEvidence),
      causes: s.causes.slice(0, PAGE.findings),
      actions: actions.map(trimAction),
      owners: s.owners.filter((o) => shown.has(o.actionId)),
    },
    totals: { moneyLost: s.moneyLost.length, waste: s.waste.length, needsAttention: s.needsAttention.length, actions: s.actions.length },
  };
}

export const ROW_LISTS = ["sources", "moneyLost", "waste", "needsAttention", "evidence", "actions"] as const;
/** One page of one list. `id` is the metric for "sources" and the finding's dedupeKey for "evidence". Returns null when that id does not exist. */
export function rows(center: Center, list: (typeof ROW_LISTS)[number], id: string, offset: number, limit: number) {
  const s = center.sections;
  const all: unknown[] | undefined = list === "sources" ? s.howIsBusiness.find((m) => m.id === id)?.sources
    : list === "evidence" ? s.needsAttention.find((f) => f.dedupeKey === id)?.evidence
    : list === "actions" ? openFirst(s.actions).map(trimAction)
    : s[list].map(finding);
  if (!all) return null;
  const page = all.slice(offset, offset + limit);
  return { list, total: all.length, offset, rows: page, nextOffset: offset + page.length < all.length ? offset + page.length : null };
}
