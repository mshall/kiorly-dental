# Role views: dental

Persona names group guides for reading. Visibility in the app is decided by permission keys (second column), never by role name.

## assistant

| Guide | Title (en) | Base permission | Risk tier |
|---|---|---|---|
| d-chair-schedule | Book a chair, move a visit and follow the patient through the day | dental.view | OPERATIONAL |
| d-chart-navigate | Read a patient's tooth chart and switch tooth numbering | dental.view | CLINICAL_RECORD_READ |
| d-files | Attach photos, X-ray images and documents to a patient | dental.chart | CLINICAL_RECORD_WRITE |
| d-lab-order | Order and track laboratory work (crowns, bridges, dentures, aligners) | dental.lab.manage | OPERATIONAL |
| d-plan-progress | Follow a multi-visit plan: record a session, item consent and materials | dental.view | CLINICAL_RECORD_WRITE |

## billing

| Guide | Title (en) | Base permission | Risk tier |
|---|---|---|---|
| d-billing-balance | Invoice a plan, take payments in parts and read the balance | dental.billing.view | FINANCIAL |
| d-billing-online | Send a Kiorly Pay payment link for the whole or part of an invoice | dental.billing.manage | FINANCIAL |
| d-plan-accept | Issue a quotation and record the patient's acceptance of a plan | dental.plan | CONSENT_FINANCIAL |

## coordinator

| Guide | Title (en) | Base permission | Risk tier |
|---|---|---|---|
| d-billing-balance | Invoice a plan, take payments in parts and read the balance | dental.billing.view | FINANCIAL |
| d-chair-schedule | Book a chair, move a visit and follow the patient through the day | dental.view | OPERATIONAL |
| d-consent | Record or withdraw a patient's consent | dental.front_desk | CONSENT |
| d-files | Attach photos, X-ray images and documents to a patient | dental.chart | CLINICAL_RECORD_WRITE |
| d-plan-accept | Issue a quotation and record the patient's acceptance of a plan | dental.plan | CONSENT_FINANCIAL |
| d-plan-build | Build a phased treatment plan, see the estimate and present it | dental.plan | CLINICAL_PLAN_FINANCIAL |

## dentist

| Guide | Title (en) | Base permission | Risk tier |
|---|---|---|---|
| d-chair-schedule | Book a chair, move a visit and follow the patient through the day | dental.view | OPERATIONAL |
| d-chart-navigate | Read a patient's tooth chart and switch tooth numbering | dental.view | CLINICAL_RECORD_READ |
| d-chart-record | Record findings on the tooth chart, sign, and correct a recording error | dental.chart | CLINICAL_RECORD_WRITE |
| d-consent | Record or withdraw a patient's consent | dental.front_desk | CONSENT |
| d-files | Attach photos, X-ray images and documents to a patient | dental.chart | CLINICAL_RECORD_WRITE |
| d-lab-order | Order and track laboratory work (crowns, bridges, dentures, aligners) | dental.lab.manage | OPERATIONAL |
| d-notes | Write, sign and add to a clinical note | dental.chart | CLINICAL_RECORD_WRITE |
| d-plan-accept | Issue a quotation and record the patient's acceptance of a plan | dental.plan | CONSENT_FINANCIAL |
| d-plan-build | Build a phased treatment plan, see the estimate and present it | dental.plan | CLINICAL_PLAN_FINANCIAL |
| d-plan-progress | Follow a multi-visit plan: record a session, item consent and materials | dental.view | CLINICAL_RECORD_WRITE |

## hygienist

| Guide | Title (en) | Base permission | Risk tier |
|---|---|---|---|
| d-chart-navigate | Read a patient's tooth chart and switch tooth numbering | dental.view | CLINICAL_RECORD_READ |
| d-chart-record | Record findings on the tooth chart, sign, and correct a recording error | dental.chart | CLINICAL_RECORD_WRITE |
| d-files | Attach photos, X-ray images and documents to a patient | dental.chart | CLINICAL_RECORD_WRITE |
| d-notes | Write, sign and add to a clinical note | dental.chart | CLINICAL_RECORD_WRITE |
