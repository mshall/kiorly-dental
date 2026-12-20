import { randomUUID } from "node:crypto";
import { VERTICAL_AGGREGATES, emitOutboxEvent } from "@kiorly/vertical-framework";
import type { Ctx } from "./core.ts";
import { MARKETPLACE_DENTAL_SOURCE, contractPort } from "./wire.ts";

/**
 * Cross-product vertical events (contracts 1.56.0 schemas; Kiorly consumes them under kiorly.vertical_events, kiorly-marketplace 25899904): VerticalBookingHeld,
 * VerticalBookingHoldResolved, FormSubmitted and InsuranceClaimStateChanged. Emitted only when the practice's `dental.vertical_events` is on (contracts 1.64.0 catalogued switch, launch-locked,
 * OFF; gate VE-WC: wc-e2e proves the Kiorly consumers, plus founder approval). Ids, states, organisation-local patient keys and hashes only; never names, answers or notes.
 * Queued for Kiorly (PENDING) only for a CONNECTED practice; otherwise kept as the local trail (LOCAL_ONLY). Validated against the contract in tests.
 */
export const FLAG_VERTICAL_EVENTS = "dental.vertical_events";
export type VerticalEventName = "VerticalBookingHeld" | "VerticalBookingHoldResolved" | "FormSubmitted" | "InsuranceClaimStateChanged";
const ROUTED = MARKETPLACE_DENTAL_SOURCE;
export const VERTICAL_EVENT_AGGREGATES = { ...VERTICAL_AGGREGATES, InsuranceClaimStateChanged: ["InsuranceClaim", "claimId"] as [string, string] };

export async function emitVertical(x: Ctx, name: VerticalEventName, data: Record<string, unknown>, idempotencyKey: string): Promise<"PENDING" | "LOCAL_ONLY" | "OFF"> {
  if (!x.flags.has(FLAG_VERTICAL_EVENTS)) return "OFF";
  const payload = Object.fromEntries(Object.entries({ product: "DENTAL", orgRef: x.orgId, ...data }).filter(([, v]) => v !== undefined));
  return emitOutboxEvent(x.c, { eventId: randomUUID(), name, version: "1", occurredAt: x.now, tenantId: x.orgId, idempotencyKey: `${name}:${idempotencyKey}`.slice(0, 200), payload },
    { aggregates: VERTICAL_EVENT_AGGREGATES, contract: contractPort, routed: ROUTED, strict: process.env.KX_CONTRACT_STRICT === "1" });
}
