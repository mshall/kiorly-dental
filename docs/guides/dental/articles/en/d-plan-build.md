---
guideId: d-plan-build
product: dental
locale: en
dir: ltr
status: SOURCE_AUTHORED
riskTier: CLINICAL_PLAN_FINANCIAL
personas: [dentist, coordinator]
lastVerified: origin/main@7221308
---

# Build a phased treatment plan, see the estimate and present it

## 1. Outcome

- Who: Clinician or coordinator with treatment-plan permission.
- Result: A draft plan with items grouped in phases, each with planned sessions and optional dependencies, then presented to the patient.

## 2. Where to start

- Path: Patients › <patient> › Treatment plans
- Open shortcut: `#/patients/<patient ref>/plans`
- On a phone or tablet: Works in a phone or tablet browser; desktop is easier for long forms.

## 3. Before you begin

- Procedures and prices come from your practice fee schedule. A procedure without a price is allowed in the plan but the estimate is then incomplete.
- Planning records what is proposed. Payment and insurance never block clinical work.

## 4. Steps

1. Select **Treatment plans**.
2. Select **New treatment plan**. _(applies when: `perm:dental.plan`)_
3. Choose **Procedure**. Depending on the procedure you are asked for a tooth, surfaces, a quadrant or an arch. Hints show if it needs written consent, an image or lab work. _(applies when: `perm:dental.plan`)_
4. Fill in **Phase**. _(applies when: `perm:dental.plan`)_
5. Fill in **session(s)**. _(applies when: `perm:dental.plan`)_
6. Choose **Depends on**. Optional: pick an item that must be done first. _(applies when: `perm:dental.plan`)_
7. Select **Add to plan**. Repeat steps 3 to 7 for each item. The estimate line updates as you add. _(applies when: `perm:dental.plan`)_
8. Select **Save as draft**. _(applies when: `perm:dental.plan`)_
9. Select **Estimate**. Opens the estimate with a price per line and the total. _(applies when: `any(perm:dental.plan | perm:dental.front_desk | perm:dental.billing.view)`)_
10. Select **Show to patient**. Shows the plan to the patient in plain words, without internal notes. _(applies when: `any(perm:dental.plan | perm:dental.front_desk | perm:dental.billing.view)`)_
11. Select **Present to patient**. _(applies when: `perm:dental.plan AND state:plan=DRAFT`)_

## 5. What can differ for you

- **Missing prices** (`state:estimate=INCOMPLETE`): The estimate lists the procedures that have no price (**No price set for**). Ask your administrator to set the fee; the patient view then shows no price.
- **No planning permission** (`!perm:dental.plan`): You can read plans but **New treatment plan** and **Present to patient** are not shown.

## 6. What you should see when it worked

"Saved" appears, the plan card shows its version, the draft status and the items by phase with a progress bar at zero.

## 7. Correct, cancel or reverse

- Before saving, remove an item with **Remove**. After saving, set an item aside with **Defer** (with a reason) or close the whole plan with **Cancel plan**. Work already done stays on record.

## 8. Common problems

| What you see | Likely reason | Safe next step |
|---|---|---|
| **No items yet** | You tried to save with no items. | Add at least one item first. |
| **Someone else changed this record. Reload and try again.** | The plan was changed by someone else. | Someone else changed this record. Reload the page and try again; nothing was lost. |

## 9. Related, questions, version

- Related guides: `d-plan-accept`, `d-plan-progress`, `d-chart-navigate`
- Last verified against: origin/main@7221308 (checked against the shipped code and locale resources; local synthetic capture only where a screenshot is listed)
- Feedback: Use the feedback link in the guide panel to report anything that no longer matches the screen.
