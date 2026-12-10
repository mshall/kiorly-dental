import { arr, bad } from "./core.ts";
import type { Ctx, Op, Rec } from "./core.ts";
import { vr } from "./vrecords.ts";

/**
 * A person's own arrangement of the command center cards: which are hidden and in what order. Presentation only: it grants nothing (each card still needs its
 * permission) and cannot touch safety banners, which are not cards. One record per person per practice.
 */
export const LAYOUT_CARDS = ["plans", "sterilization", "recall"] as const;
const known = (v: unknown, name: string): string[] => {
  const list = arr(v ?? [], name).map(String);
  if (list.some((x) => !(LAYOUT_CARDS as readonly string[]).includes(x)) || new Set(list).size !== list.length) throw bad(`${name} must list known cards once`);
  return list;
};

export function layoutApi(op: Op) {
  const mine = (x: Ctx) => vr.find(x.c, x.orgId, "ui_layout", x.p.userId);
  const get = op({ name: "get-layout", perm: ["dental.view"] }, async (x) => { const r = await mine(x); const kept = (v: unknown) => (Array.isArray(v) ? v.filter((n): n is string => (LAYOUT_CARDS as readonly string[]).includes(n as string)) : []);
    return { order: kept((r?.data as Rec)?.order), hidden: kept((r?.data as Rec)?.hidden) }; });
  const set = op({ name: "set-layout", perm: ["dental.view"], write: true, entity: "ui-layout" }, async (x, i: Rec) => {
    const data = { order: known(i.order, "order"), hidden: known(i.hidden, "hidden") };
    if (await mine(x)) await vr.update(x, "ui_layout", x.p.userId, data); else await vr.put(x, "ui_layout", x.p.userId, data);
    return data;
  });
  return { getLayout: get, setLayout: set };
}
