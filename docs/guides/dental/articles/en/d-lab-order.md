---
guideId: d-lab-order
product: dental
locale: en
dir: ltr
status: SOURCE_AUTHORED
riskTier: OPERATIONAL
personas: [assistant, dentist]
lastVerified: origin/main@7221308
---

# Order and track laboratory work (crowns, bridges, dentures, aligners)

## 1. Outcome

- Who: Assistant or clinician with lab permission.
- Result: A work order that you can follow from draft to sent, in production, shipped, received and fitted, with overdue and remake counts.

## 2. Where to start

- Path: Lab work
- Open shortcut: `#/lab`
- On a phone or tablet: Works in a phone or tablet browser; desktop is easier for long forms.

## 3. Before you begin

- Dental lab work only. Biopsies and pathology go to a pathology laboratory, never through this screen.
- A physical impression must be disinfected before it leaves the clinic.

## 4. Steps

1. Select **Lab work**.
2. Select **New lab work order**. _(applies when: `perm:dental.lab.manage`)_
3. Choose **Patient**. _(applies when: `perm:dental.lab.manage`)_
4. Choose **Work type**. _(applies when: `perm:dental.lab.manage`)_
5. Fill in **Teeth**. FDI numbers separated by commas. _(applies when: `perm:dental.lab.manage`)_
6. Choose **Material**. _(applies when: `perm:dental.lab.manage`)_
7. Fill in **Shade**. Needed for tooth-coloured work, for example A2. _(applies when: `perm:dental.lab.manage`)_
8. Choose **Made by**. **Outside lab** or **In-house**, then the lab. _(applies when: `perm:dental.lab.manage`)_
9. Choose **Impression**. **Physical** or **Digital scan**. For a scan, enter **Scan file reference**. _(applies when: `perm:dental.lab.manage`)_
10. Select **Record disinfection**. For a physical impression: enter the disinfectant used. _(applies when: `perm:dental.lab.manage AND state:order=DRAFT`)_
11. Select **Send**. _(applies when: `perm:dental.lab.manage AND state:order=DRAFT`)_

## 5. What can differ for you

- **Following the order** (`perm:dental.lab.manage`): On the same row use the next button: **Lab accepted** or **Lab rejected**, then **In production**, **Shipped**, **Received**, then **Try-in** or **Fitted, complete**.
- **No lab permission** (`!perm:dental.lab.manage`): The Lab work item is not in your menu.

## 6. What you should see when it worked

"Saved" appears and the order is listed with a status badge; the overdue badge appears when the due date has passed.

## 7. Correct, cancel or reverse

- If the lab result is not right, select **Request remake** and give the reason: the remake count goes up. **Needs adjustment** is for small changes at try-in.

## 8. Common problems

| What you see | Likely reason | Safe next step |
|---|---|---|
| **Record the impression disinfection before sending.** | A physical impression has no disinfection record. | Record the disinfection, then send again. |

## 9. Related, questions, version

- Related guides: `d-plan-progress`, `d-chair-schedule`
- Last verified against: origin/main@7221308 (checked against the shipped code and locale resources; local synthetic capture only where a screenshot is listed)
- Feedback: Use the feedback link in the guide panel to report anything that no longer matches the screen.
