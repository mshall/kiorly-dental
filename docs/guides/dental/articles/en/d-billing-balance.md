---
guideId: d-billing-balance
product: dental
locale: en
dir: ltr
status: SOURCE_AUTHORED
riskTier: FINANCIAL
personas: [billing, coordinator]
lastVerified: origin/main@7221308
---

# Invoice a plan, take payments in parts and read the balance

## 1. Outcome

- Who: Billing staff with billing-management permission; others with billing-view permission can read.
- Result: An issued invoice, each payment recorded as its own line, and a balance equal to issued invoices minus payments.

## 2. Where to start

- Path: Patients › <patient> › Billing
- Open shortcut: `#/patients/<patient ref>/billing  (all invoices: #/billing)`
- On a phone or tablet: Works in a phone or tablet browser; desktop is easier for long forms.

## 3. Before you begin

- A plan that is accepted, in progress or completed, with prices in your fee schedule.
- This is the clinic's own payment record. Kiorly Dental does not report to any tax authority.

## 4. Steps

1. Select **Billing**. _(applies when: `perm:dental.billing.view`)_
2. Select **Invoice from plan**. Choose the **Plan**, tick the items to invoice and select **Create invoice**. Items without a price cannot be invoiced. _(applies when: `perm:dental.billing.manage`)_
3. Select **Issue**. _(applies when: `perm:dental.billing.manage AND state:invoice=DRAFT`)_
4. Select **Take payment**. Enter **Amount** (it starts with the full balance: change it for a part payment), choose **Method** and, if you have one, **Reference**. _(applies when: `perm:dental.billing.manage AND state:invoice=ISSUED`)_
5. Check **Balance**. Open the invoice number to see total, paid and balance, and every receipt line. The patient's **Balance** is on the overview tab.
6. Select **Export CSV for your accountant**. Optional: a CSV for your accountant. _(applies when: `perm:dental.billing.view`)_

## 5. What can differ for you

- **Instalments** (`any`): There is no instalment-schedule screen in the web app today. Record each payment as it is received with **Take payment**; the balance falls with each one.
- **View only** (`!perm:dental.billing.manage`): You can read invoices and balances. **Invoice from plan** and **Take payment** are not shown.

## 6. What you should see when it worked

"Saved" appears; the invoice shows the new paid amount and a smaller balance, with the payment listed in the receipts table. A fully paid invoice shows the paid status.

## 7. Correct, cancel or reverse

- A payment recorded by mistake is reversed with **Refund** (it needs a payment first); the refund shows as its own line. An invoice with no payments can be voided with **Void**; it stays on file.

## 8. Common problems

| What you see | Likely reason | Safe next step |
|---|---|---|
| **There is no accepted plan to invoice.** | No accepted plan to invoice. | Present and accept the plan first (see the plan guides). |
| **Someone else changed this record. Reload and try again.** | Another person changed the invoice, for example recorded a payment. | Reload and check the receipts before recording again: this avoids a double payment line. |

## 9. Related, questions, version

- Related guides: `d-billing-online`, `d-plan-accept`
- Last verified against: origin/main@7221308 (checked against the shipped code and locale resources; local synthetic capture only where a screenshot is listed)
- Feedback: Use the feedback link in the guide panel to report anything that no longer matches the screen.
