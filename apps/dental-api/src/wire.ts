import * as contracts from "@kiorly/contracts";
import { contractPortFrom } from "@kiorly/vertical-framework";
import type { AggregateMap, ContractPort } from "@kiorly/vertical-framework";

/** @kiorly/contracts (pinned 1.73.0, vendored) behind the vertical framework's ContractPort (S24: the shared KVF builder, no local copy). */
export const contractPort: ContractPort = contractPortFrom(contracts);

/** Contract aggregate per Dental event (contracts 1.26.0). */
export const DENTAL_AGGREGATES: AggregateMap = {
  DentalExamSigned: ["DentalExam", "examId"], DentalTreatmentPlanAccepted: ["DentalTreatmentPlan", "planId"], DentalTreatmentItemCompleted: ["DentalTreatmentPlan", "planId"],
  DentalWorkOrderStateChanged: ["DentalWorkOrder", "workOrderId"], DentalSterilizationRecallRaised: ["DentalSterilizationCycle", "cycleId"], DentalImagingRequested: ["DentalImagingRequest", "requestId"],
  DentalAppointmentStateChanged: ["DentalAppointment", "appointmentId"], DentalConsentSigned: ["DentalConsent", "consentId"], DentalInvoiceIssued: ["DentalInvoice", "invoiceId"],
  DentalPaymentRecorded: ["DentalInvoice", "invoiceId"], DentalPrescriptionIssued: ["DentalPrescription", "prescriptionId"],
};

/**
 * Types a Kiorly receiver accepts from Kiorly Dental. Empty today: kiorly-marketplace has no dental webhook source, so every Dental event stays in the local outbox
 * (LOCAL_ONLY) instead of piling up as PENDING with nowhere to go. Adding a type here needs the receiver first.
 */
export const MARKETPLACE_ROUTED: ReadonlySet<string> = new Set<string>();

/**
 * What the Kiorly Dental webhook source accepts (kiorly-marketplace webhooks.service DENTAL_SOURCE_EVENTS = the vertical events; anything else is 403
 * EVENT_NOT_PERMITTED), limited to the four Dental emits (vevents.ts). Only these are queued PENDING and only these are ever posted (outbox.ts kiorlySender).
 */
export const MARKETPLACE_DENTAL_SOURCE: ReadonlySet<string> = new Set(["VerticalBookingHeld", "VerticalBookingHoldResolved", "FormSubmitted", "InsuranceClaimStateChanged"]);
