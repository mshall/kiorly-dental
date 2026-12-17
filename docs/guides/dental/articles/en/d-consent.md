---
guideId: d-consent
product: dental
locale: en
dir: ltr
status: SOURCE_AUTHORED
riskTier: CONSENT
personas: [coordinator, dentist]
lastVerified: origin/main@7221308
---

# Record or withdraw a patient's consent

## 1. Outcome

- Who: Front desk or clinic coordinator with front-desk permission.
- Result: A consent record shows who agreed, to which approved form version, and when.

## 2. Where to start

- Path: Patients › <patient> › Consents
- Open shortcut: `#/patients/<patient ref>/consents`
- On a phone or tablet: Signing on a tablet works well with the drawn signature.

## 3. Before you begin

- A consent form approved by legal review must exist. If none is approved, signing is blocked.
- For a patient under the guardian-consent age, a guardian signs and you need the guardian identifier.

## 4. Steps

1. Select **Consents**.
2. Select **Sign a consent form**. _(applies when: `perm:dental.front_desk`)_
3. Choose **Form**. Read the form text in **Form text** with the patient. _(applies when: `perm:dental.front_desk`)_
4. Choose **Given by**. _(applies when: `perm:dental.front_desk`)_
5. Fill in **Name of the person signing**. _(applies when: `perm:dental.front_desk`)_
6. Fill in **Guardian identifier**. _(applies when: `perm:dental.front_desk AND state:minor=true`)_
7. Fill in **Witness (optional)**. _(applies when: `perm:dental.front_desk`)_
8. Choose **Signature**. **Typed name** or **Drawn on screen**. If drawn, sign in the signature area first. _(applies when: `perm:dental.front_desk`)_
9. Select **Sign**. _(applies when: `perm:dental.front_desk`)_

## 5. What can differ for you

- **No approved form** (`state:forms=NONE`): A notice says no consent form has been approved yet and nothing can be signed. Ask the person who manages your legal templates.
- **Withdraw** (`perm:dental.front_desk`): On a valid consent select **Withdraw**, enter a reason and confirm.

## 6. What you should see when it worked

"Consent recorded" appears and the consent is listed with a valid status, its form version and who gave it.

## 7. Correct, cancel or reverse

- To reverse, use **Withdraw** with a reason. Work that depends on this consent can no longer start. The original record stays visible as withdrawn.

## 8. Common problems

| What you see | Likely reason | Safe next step |
|---|---|---|
| **No consent form has been approved by legal review yet, so nothing can be signed. Ask the person responsible to approve the forms in Settings.** | No approved template exists. | Ask your practice administrator to check your access. |
| **Draw the signature first.** | Drawn signature selected but the area is empty. | Draw the signature or switch to typed name. |

## 9. Related, questions, version

- Related guides: `d-plan-accept`, `d-plan-progress`
- Last verified against: origin/main@7221308 (checked against the shipped code and locale resources; local synthetic capture only where a screenshot is listed)
- Feedback: Use the feedback link in the guide panel to report anything that no longer matches the screen.
