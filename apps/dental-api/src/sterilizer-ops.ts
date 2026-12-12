import { DomainError } from "@kiorly/vertical-framework";
import type { SterilizerCycle } from "@kiorly/dental-domain";
import { bad, ident, num, row, str } from "./core.ts";
import type { Ctx, Deps, Op, Rec } from "./core.ts";
import { vr, view } from "./vrecords.ts";
import { sterilizationQuality } from "./sterilization-quality.ts";

/**
 * The steps around a recorded cycle: a load that is running, its unload by a named person, and a READ-ONLY view of a connected sterilizer.
 * Nothing here releases anything: release stays decideCycle on the recorded results under the practice's signed policy. No countdown, no time-based change.
 * There is no real device adapter; deps.sterilizerDevice is absent in every deployment until a device is approved.
 */
const STER = { perm: ["dental.sterilization.manage"], write: true, entity: "sterilization" };
const STALE_MS = 120_000;

export function sterilizerOpsApi(op: Op, d: Deps) {
  const loadStart = op({ name: "start-sterilizer-load", ...STER }, async (x, i: Rec) => {
    const id = ident(i.loadId, "loadId"); const sterilizerId = ident(i.sterilizerId, "sterilizerId");
    const cycleNumber = num(i.cycleNumber, "cycleNumber"); if (!Number.isInteger(cycleNumber) || cycleNumber < 1) throw bad("cycleNumber must be a positive whole number");
    await x.c.query("select pg_advisory_xact_lock(hashtext($1))", [`sterilizer:${x.orgId}:${sterilizerId}`]);
    if ((await vr.list(x.c, x.orgId, "ster_load", { state: "RUNNING" })).some((r) => (r.data as Rec).sterilizerId === sterilizerId)) throw new DomainError("LOAD_RUNNING", "this sterilizer already has a running load");
    return view(await vr.put(x, "ster_load", id, { sterilizerId, cycleNumber, program: str(i.program, "program", 60), ...(i.contents ? { contents: str(i.contents, "contents", 300) } : {}), startedAt: x.now, startedBy: x.p.userId }, { state: "RUNNING" }));
  });
  const loadAbort = op({ name: "abort-sterilizer-load", ...STER }, async (x, i: Rec) => {
    const r = await vr.get(x.c, x.orgId, "ster_load", ident(i.loadId, "loadId"), true); if (r.state !== "RUNNING") throw new DomainError("LOAD_CLOSED", "the load is no longer running");
    return view(await vr.update(x, "ster_load", r.id, { ...r.data, abortedAt: x.now, abortedBy: x.p.userId, reason: str(i.reason, "reason", 200) }, { state: "ABORTED" }));
  });
  const loadList = op({ name: "list-sterilizer-loads", perm: ["dental.view", "dental.sterilization.manage"] }, async (x) => ({ loads: (await vr.list(x.c, x.orgId, "ster_load", { state: "RUNNING" })).map(view) }));
  const unload = op({ name: "unload-sterilizer-cycle", ...STER }, async (x, i: Rec) => {
    const id = ident(i.cycleId, "cycleId"); const r = await row(x.c, "sterilizer_cycles", x.orgId, id, true); const cur = r.cycle as SterilizerCycle;
    if (cur.unloadedAt) throw new DomainError("ALREADY_UNLOADED", "the unload is already recorded");
    const next: SterilizerCycle = { ...cur, unloadedAt: x.now, unloadedBy: x.p.userId };
    await x.c.query("update sterilizer_cycles set cycle=$3 where org_id=$1 and id=$2", [x.orgId, id, JSON.stringify(next)]);
    return { id, unloadedAt: next.unloadedAt, unloadedBy: next.unloadedBy, decision: r.decision, recalled: r.recalled };
  });
  const devices = op({ name: "sterilizer-devices", perm: ["dental.view", "dental.sterilization.manage"] }, async (x: Ctx) => {
    if (!d.sterilizerDevice) return { configured: false, readOnly: true, devices: [] };
    try {
      const now = Date.parse(x.now);
      const list = await d.sterilizerDevice.status(x.orgId);
      // an old signal is "unknown", never the last phase it reported
      return { configured: true, readOnly: true, devices: list.map((v) => { const stale = !(now - Date.parse(v.observedAt) <= STALE_MS); return { sterilizerId: v.sterilizerId, observedAt: v.observedAt, stale, phase: stale ? "UNKNOWN" : v.phase }; }) };
    } catch { return { configured: true, readOnly: true, devices: [], unavailable: true }; }
  });
  const evidence = op({ name: "sterilization-evidence", perm: ["dental.view", "dental.sterilization.manage"] }, async (x: Ctx) => {
    const rows = (await x.c.query("select cycle from sterilizer_cycles where org_id=$1 and (cycle->>'startedAt')::timestamptz > $2::timestamptz - interval '60 days'", [x.orgId, x.now])).rows;
    return sterilizationQuality(rows.map((r) => r.cycle as SterilizerCycle), x.now.slice(0, 10));
  });
  return { loadStart, loadAbort, loadList, unload, devices, evidence };
}
