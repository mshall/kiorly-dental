---
guideId: d-billing-online
product: dental
locale: en
dir: ltr
status: SOURCE_AUTHORED
riskTier: FINANCIAL
personas: [billing]
lastVerified: origin/main@7221308
---

# Send a Kiorly Pay payment link for the whole or part of an invoice

## 1. Outcome

- Who: Billing staff with billing-management permission, in practices where Kiorly Pay is switched on.
- Result: The patient receives a link to the secure payment page; the invoice shows the payment only after the payment service confirms it.

## 2. Where to start

- Path: Billing › Invoices
- Open shortcut: `#/billing/invoices`
- On a phone or tablet: Works in a phone or tablet browser; desktop is easier for long forms.

## 3. Before you begin

- Kiorly Pay is available only when Kiorly has switched it on for your practice. The screen does not show whether the payment service is in test or live mode, so confirm with Kiorly before using it with real patients.
- The invoice must be issued and have a balance.

## 4. Steps

1. Select **Billing**. _(applies when: `perm:dental.billing.view`)_
2. Select **Pay online**. On the invoice row. Enter the **Amount**: keep the full balance, or lower it for a part payment. _(applies when: `perm:dental.billing.manage AND flag:dental.kiorly_pay AND state:invoice=ISSUED`)_
3. Select **Create payment link**. _(applies when: `perm:dental.billing.manage AND flag:dental.kiorly_pay`)_
4. Check **Payment link**. Share the link with the patient. It shows the amount and its status. _(applies when: `flag:dental.kiorly_pay`)_
5. Select **Copy link**. Alternative: open the invoice number, select **Payment link**, then copy the link. _(applies when: `perm:dental.billing.manage AND flag:dental.kiorly_pay`)_

## 5. What can differ for you

- **Kiorly Pay off** (`!flag:dental.kiorly_pay`): The online payment and link buttons are not shown. Record cash, card or bank-transfer payments with the take-payment guide.
- **Part payments** (`flag:dental.kiorly_pay`): Each part payment is its own link. Create another link for the next part once the invoice shows the first one.

## 6. What you should see when it worked

The dialog shows the link with the amount and a status. The invoice's paid amount changes only after the payment service confirms; never mark it paid yourself.

## 7. Correct, cancel or reverse

- If the status is unclear, do not create a second link for the same amount. Reload the invoice and check its receipts first; only if no payment shows and the patient has not paid, create a new link.
- To return money already paid online use **Refund** on the invoice.

## 8. Common problems

| What you see | Likely reason | Safe next step |
|---|---|---|
| The payment buttons are missing | Kiorly Pay is off for your practice or your role cannot manage billing. | Ask your practice administrator to check your access. |
| **You do not have permission for this.** | Your role does not include this action. | Ask your practice administrator to check your access. |

## 9. Related, questions, version

- Related guides: `d-billing-balance`
- Last verified against: origin/main@7221308 (checked against the shipped code and locale resources; local synthetic capture only where a screenshot is listed)
- Feedback: Use the feedback link in the guide panel to report anything that no longer matches the screen.
