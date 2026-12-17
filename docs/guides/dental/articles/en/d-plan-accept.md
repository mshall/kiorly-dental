---
guideId: d-plan-accept
product: dental
locale: en
dir: ltr
status: SOURCE_AUTHORED
riskTier: CONSENT_FINANCIAL
personas: [coordinator, dentist, billing]
lastVerified: origin/main@7221308
---

# Issue a quotation and record the patient's acceptance of a plan

## 1. Outcome

- Who: Coordinator or clinician with plan permission. Issuing a quotation also works with billing-management permission.
- Result: A versioned quotation for the money, and, separately, a recorded acceptance of the presented plan backed by a signed consent.

## 2. Where to start

- Path: Patients › <patient> › Treatment plans
- Open shortcut: `#/patients/<patient ref>/plans`
- On a phone or tablet: Works in a phone or tablet browser; desktop is easier for long forms.

## 3. Before you begin

- The plan has been presented to the patient.
- Accepting a price is not accepting treatment and is not consent. Both are recorded separately.

## 4. Steps

1. Select **Treatment plans**.
2. Select **Quotations**. Opens the quotations of this plan.
3. Select **Issue a quotation**. A new version replaces an older one when the plan has changed. _(applies when: `any(perm:dental.plan | perm:dental.billing.manage)`)_
4. Select **Accept price**. Or **Decline price**. Choose who is giving the answer, enter the signer's name and confirm.
5. Select **Close**.
6. Select **Record acceptance**. A consent form dialog opens: complete it as in the consent guide, then name the guardian if the patient is under age. _(applies when: `perm:dental.plan AND state:plan=PRESENTED`)_

## 5. What can differ for you

- **Patient declines the plan** (`state:plan=PRESENTED`): Select **Declined** instead of **Record acceptance**.
- **Price changed** (`state:quotation=PLAN_CHANGED`): The quotation shows **The plan changed: issue a new one**. Issue a new one before asking for a decision.
- **Under age** (`state:minor=true`): A guardian must sign and give an identifier.

## 6. What you should see when it worked

The quotation shows its status; after acceptance of the plan "Plan accepted" appears and the card shows who accepted and the date.

## 7. Correct, cancel or reverse

- A quotation can be withdrawn while it is still issued. To reverse a consent use the consent guide's withdraw step; the plan can be closed with **Cancel plan**.

## 8. Common problems

| What you see | Likely reason | Safe next step |
|---|---|---|
| **No consent form has been approved by legal review yet, so nothing can be signed. Ask the person responsible to approve the forms in Settings.** | No approved consent template. | Ask your practice administrator to check your access. |
| **Someone else changed this record. Reload and try again.** | The plan or quotation changed. | Someone else changed this record. Reload the page and try again; nothing was lost. |

## 9. Related, questions, version

- Related guides: `d-consent`, `d-plan-build`, `d-billing-balance`
- Last verified against: origin/main@7221308 (checked against the shipped code and locale resources; local synthetic capture only where a screenshot is listed)
- Feedback: Use the feedback link in the guide panel to report anything that no longer matches the screen.
