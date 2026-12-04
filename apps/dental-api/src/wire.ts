import * as contracts from "@kiorex/contracts";
import { contractPortFrom } from "@kiorly/vertical-framework";
import type { AggregateMap, ContractPort } from "@kiorly/vertical-framework";

/** @kiorex/contracts (pinned 1.70.0, vendored) behind the vertical framework's ContractPort (S24: the shared KVF builder, no local copy). */
export const contractPort: ContractPort = contractPortFrom(contracts);

/** Contract aggregate per Dental event (contracts 1.26.0). */
export const DENTAL_AGGREGATES: AggregateMap = {
  DentalExamSigned: ["DentalExam", "examId"], DentalTreatmentPlanAccepted: ["DentalTreatmentPlan", "planId"], DentalTreatmentItemCompleted: ["DentalTreatmentPlan", "planId"],
  DentalWorkOrderStateChanged: ["DentalWorkOrder", "workOrderId"], DentalSterilizationRecallRaised: ["DentalSterilizationCycle", "cycleId"], DentalImagingRequested: ["DentalImagingRequest", "requestId"],
  DentalAppointmentStateChanged: ["DentalAppointment", "appointmentId"], DentalConsentSigned: ["DentalConsent", "consentId"], DentalInvoiceIssued: ["DentalInvoice", "invoiceId"],
  DentalPaymentRecorded: ["DentalInvoice", "invoiceId"], DentalPrescriptionIssued: ["DentalPrescription", "prescriptionId"],
};

/**
 * Types a Kiorex receiver accepts from Kiorly Dental. Empty today: kiorex-platform has no dental webhook source, so every Dental event stays in the local outbox
 * (LOCAL_ONLY) instead of piling up as PENDING with nowhere to go. Adding a type here needs the receiver first.
 */
export const KIOREX_ROUTED: ReadonlySet<string> = new Set<string>();
