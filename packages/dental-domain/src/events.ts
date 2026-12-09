/**
 * Dental domain events. Ids, versions, codes and hashes only: never names, notes, findings or measurements (no PHI).
 * Phase 0: emitted to the product outbox only; they are not in @kiorex/contracts until a consumer exists (no Kiorex consumer yet).
 */
export const DENTAL_EVENTS = {
  DentalExamSigned: { version: "1.0.0", fields: ["examId", "chartId", "patientRef", "version", "sealSha256", "signedAt"] },
  DentalTreatmentPlanAccepted: { version: "1.0.0", fields: ["planId", "patientRef", "version", "acceptedDigest", "acceptedAt"] },
  DentalTreatmentItemCompleted: { version: "1.0.0", fields: ["planId", "itemId", "procedureCode", "completedAt"] },
  DentalWorkOrderStateChanged: { version: "1.0.0", fields: ["workOrderId", "vendorId", "state", "at"] },
  DentalSterilizationRecallRaised: { version: "1.0.0", fields: ["cycleId", "sterilizerId", "affectedCycles", "exposedVisitCount", "at"] },
  DentalImagingRequested: { version: "1.0.0", fields: ["requestId", "patientRef", "modalityCode", "route", "at"] },
  DentalAppointmentStateChanged: { version: "1.0.0", fields: ["appointmentId", "chairId", "state", "start", "at"] },
  DentalConsentSigned: { version: "1.0.0", fields: ["consentId", "patientRef", "kind", "templateVersion", "at"] },
  DentalInvoiceIssued: { version: "1.0.0", fields: ["invoiceId", "patientRef", "totalMinor", "currency", "at"] },
  DentalPaymentRecorded: { version: "1.0.0", fields: ["invoiceId", "receiptId", "kind", "amountMinor", "currency", "at"] },
  DentalPrescriptionIssued: { version: "1.0.0", fields: ["prescriptionId", "patientRef", "at"] },
} as const;
export type DentalEventName = keyof typeof DENTAL_EVENTS;

/** Cross-product vertical events Dental emits through apps/dental-api/src/vevents.ts (contracts 1.56.0 schemas, only while `dental.vertical_events` is on). Declared in the manifest, not Dental-owned wire names. */
export const DENTAL_CROSS_PRODUCT_EVENTS = {
  VerticalBookingHeld: { version: "1.0.0", description: "A booking slot was held for a patient (hold id, service ref and interval only)" },
  VerticalBookingHoldResolved: { version: "1.0.0", description: "A booking hold was confirmed, released or expired (hold id, outcome and booking ref only)" },
  FormSubmitted: { version: "1.0.0", description: "A digital form was submitted (template and submission ids, form version only)" },
  InsuranceClaimStateChanged: { version: "1.0.0", description: "A manual insurance claim changed state (ids and state only)" },
} as const;
