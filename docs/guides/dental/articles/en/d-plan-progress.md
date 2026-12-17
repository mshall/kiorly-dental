---
guideId: d-plan-progress
product: dental
locale: en
dir: ltr
status: SOURCE_AUTHORED
riskTier: CLINICAL_RECORD_WRITE
personas: [dentist, assistant]
lastVerified: origin/main@7221308
---

# Follow a multi-visit plan: record a session, item consent and materials

## 1. Outcome

- Who: Dentist with treat permission; assistant with assist permission can record materials.
- Result: Each visit adds to the plan's progress; the plan moves from accepted to in progress to completed as items finish.

## 2. Where to start

- Path: Patients › <patient> › Chairside
- Open shortcut: `#/patients/<patient ref>/chairside`
- On a phone or tablet: Made for tablet use at the chair.

## 3. Before you begin

- The plan is accepted. Items that need written consent show a no-consent badge until consent is signed.

## 4. Steps

1. Select **Chairside**.
2. Check **Treatment to do**. Each row shows sessions done out of planned and the consent badge.
3. Select **Sign consent**. On the plan card in the plans tab. Complete the consent form as in the consent guide. _(applies when: `perm:dental.treat AND state:item=NEEDS_CONSENT`)_
4. Select **Record material**. Choose the lot and the quantity. A recalled or expired lot cannot be chosen. _(applies when: `any(perm:dental.treat | perm:dental.assist)`)_
5. Select **Complete a session**. Use it once per visit, after the work was done. _(applies when: `perm:dental.treat`)_
6. Select **Defer**. Only if an item is set aside; enter the reason. _(applies when: `perm:dental.plan`)_

## 5. What can differ for you

- **Assistant** (`perm:dental.assist AND !perm:dental.treat`): You can record materials. **Complete a session** is not shown: the treating dentist records the session.
- **Plan not accepted** (`!state:plan=ACCEPTED`): Session buttons appear only for accepted or in-progress plans: the chairside tab shows **Nothing accepted is waiting**.

## 6. What you should see when it worked

"Saved" appears and the item shows one more session done, for example 1 / 3, and the progress bar of the plan moves.

## 7. Correct, cancel or reverse

- A recorded session is part of the record and has no undo button. If it was recorded by mistake, tell the treating dentist and your administrator so it can be corrected under your practice's correction process.

## 8. Common problems

| What you see | Likely reason | Safe next step |
|---|---|---|
| **No usable lot in stock** | No active, unexpired lot with stock. | Ask the person who receives stock to add a lot. |
| **Someone else changed this record. Reload and try again.** | Someone else updated the plan. | Someone else changed this record. Reload the page and try again; nothing was lost. |

## 9. Related, questions, version

- Related guides: `d-plan-build`, `d-consent`, `d-lab-order`
- Last verified against: origin/main@7221308 (checked against the shipped code and locale resources; local synthetic capture only where a screenshot is listed)
- Feedback: Use the feedback link in the guide panel to report anything that no longer matches the screen.
