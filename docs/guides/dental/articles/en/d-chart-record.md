---
guideId: d-chart-record
product: dental
locale: en
dir: ltr
status: SOURCE_AUTHORED
riskTier: CLINICAL_RECORD_WRITE
personas: [dentist, hygienist]
lastVerified: origin/main@7221308
---

# Record findings on the tooth chart, sign, and correct a recording error

## 1. Outcome

- Who: Clinician with chart permission to record; clinician with signing permission to sign or amend.
- Result: A draft examination holds the findings you recorded; once signed it is sealed, and any later correction is a new version with a reason.

## 2. Where to start

- Path: Patients › <patient> › Chart
- Open shortcut: `#/patients/<patient ref>/chart`
- On a phone or tablet: Works in a tablet browser at the chair. Use a desktop for long sessions.

## 3. Before you begin

- You have chart permission. The examination must still be a draft to add or remove findings.
- The record is what you observed. This guide covers how to record, not what to treat.

## 4. Steps

1. Select **Chart**.
2. Select **Start examination**. Choose the **Dentition**, then confirm. _(applies when: `perm:dental.chart AND state:exam=NONE`)_
3. Select the tooth on the chart. _(applies when: `perm:dental.chart`)_
4. Choose **Condition**. _(applies when: `perm:dental.chart`)_
5. Choose **Surfaces**. Required for surface conditions: select at least one surface. _(applies when: `perm:dental.chart`)_
6. Choose **Material**. Shown for restorations and crowns. _(applies when: `perm:dental.chart`)_
7. Fill in **Note**. _(applies when: `perm:dental.chart`)_
8. Select **Add finding**. _(applies when: `perm:dental.chart`)_
9. Select **Sign**. Read the confirmation text, then confirm. Signing seals the examination. _(applies when: `perm:dental.sign AND state:exam=DRAFT`)_

## 5. What can differ for you

- **Cannot sign** (`!perm:dental.sign`): You can record findings but the **Sign** button is not shown. A clinician with signing permission signs.
- **After signing** (`state:exam=SIGNED`): Findings can no longer be added or removed. Use **New examination** for a new visit, or **Amend** to correct the signed one.
- **Two people editing** (`any`): Someone else changed this record. Reload the page and try again; nothing was lost.

## 6. What you should see when it worked

A "Saved" message appears after each finding; after signing you see "Examination signed" and the status changes to signed.

## 7. Correct, cancel or reverse

- Before signing: select the tooth and use **Remove** next to a wrong finding, or **Clear this tooth** to clear that tooth.
- After signing (approved correction): select **Amend**, enter the reason and confirm. A new version is created and the signed one stays on record. Use **Compare** to see the difference.

## 8. Common problems

| What you see | Likely reason | Safe next step |
|---|---|---|
| **Select at least one surface first.** | A surface condition needs at least one surface. | Select a surface on the chart or in the surface chips, then add again. |
| **Someone else changed this record. Reload and try again.** | Another user changed the same examination. | Someone else changed this record. Reload the page and try again; nothing was lost. |

## 9. Related, questions, version

- Related guides: `d-chart-navigate`, `d-notes`, `d-plan-build`
- Last verified against: origin/main@7221308 (checked against the shipped code and locale resources; local synthetic capture only where a screenshot is listed)
- Feedback: Use the feedback link in the guide panel to report anything that no longer matches the screen.
