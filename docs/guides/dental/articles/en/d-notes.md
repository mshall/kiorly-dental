---
guideId: d-notes
product: dental
locale: en
dir: ltr
status: SOURCE_AUTHORED
riskTier: CLINICAL_RECORD_WRITE
personas: [dentist, hygienist]
lastVerified: origin/main@7221308
---

# Write, sign and add to a clinical note

## 1. Outcome

- Who: Clinician with chart permission to write; clinician with signing permission to sign.
- Result: A signed, sealed note on the patient's record; later additions are addenda, never silent edits.

## 2. Where to start

- Path: Patients › <patient> › Notes
- Open shortcut: `#/patients/<patient ref>/notes`
- On a phone or tablet: Works in a phone or tablet browser; desktop is easier for long forms.

## 3. Before you begin

- The patient is open and you have chart permission.

## 4. Steps

1. Select **Notes**.
2. Select **New note**. _(applies when: `perm:dental.chart`)_
3. Choose **Type**. _(applies when: `perm:dental.chart`)_
4. Fill in **Complaint (S)**. Then **Findings (O)**, **Assessment (A)** and **Plan (P)** as needed, or just **Text**. _(applies when: `perm:dental.chart`)_
5. Select **Save**. _(applies when: `perm:dental.chart`)_
6. Select **Sign**. This button is on the note card. Signing seals the note. _(applies when: `perm:dental.sign AND state:note=DRAFT`)_

## 5. What can differ for you

- **Edit a draft** (`state:note=DRAFT`): **Edit** is available on a draft note that you wrote yourself.
- **Signed note** (`state:note=SIGNED`): A signed note cannot be edited. Use **Add addendum** to add more.

## 6. What you should see when it worked

The note shows a draft or signed badge. After signing, the message "Note signed" appears and the card shows its seal with a check mark.

## 7. Correct, cancel or reverse

- Draft: use **Edit**, correct the text and **Save**.
- Signed (approved correction): add **Add addendum** explaining the correction. The original stays unchanged.

## 8. Common problems

| What you see | Likely reason | Safe next step |
|---|---|---|
| **Someone else changed this record. Reload and try again.** | The note was changed elsewhere. | Someone else changed this record. Reload the page and try again; nothing was lost. |
| **You do not have permission for this.** | Your role does not include this action. | Ask your practice administrator to check your access. |

## 9. Related, questions, version

- Related guides: `d-chart-record`, `d-files`
- Last verified against: origin/main@7221308 (checked against the shipped code and locale resources; local synthetic capture only where a screenshot is listed)
- Feedback: Use the feedback link in the guide panel to report anything that no longer matches the screen.
