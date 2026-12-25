import { flagBlockedByControlPlane } from "./flag-snapshot-cache.ts";

/**
 * KUXF kill switches the Kiorly staff app reads from `GET /v1/mobile/bootstrap` `flags` (W436, follow-up of W404). Class Module, default ON, no launch lock, no gate.
 * They are not Dental manifest flags (the manifest namespace is `dental.*`), so they are evaluated here: ON unless the practice's own flag row says `enabled=false`,
 * or the control-plane snapshot (through the last-known-good cache) switches the key OFF globally or for the market. A snapshot that does not list the key leaves it ON.
 * The staff app treats an absent key as ON and only an explicit false as OFF, so every key is always written, true or false.
 * Nothing else is gated by them: they never change modules, entitlement, activation, permissions or any clinical behaviour.
 */
export const KUXF_KILL_SWITCH_KEYS = ["kuxf.deep_links", "kuxf.barcode", "kuxf.offline", "kuxf.wallet", "kuxf.nfc"] as const;
export const isKuxfKillSwitch = (key: string): boolean => (KUXF_KILL_SWITCH_KEYS as readonly string[]).includes(key);

export function kuxfFlags(rows: readonly { key: string; enabled: boolean }[]): Record<string, boolean> {
  const byKey = new Map(rows.map((r) => [r.key, r.enabled]));
  return Object.fromEntries(KUXF_KILL_SWITCH_KEYS.map((k) => [k, (byKey.get(k) ?? true) && !flagBlockedByControlPlane(k, false)]));
}
