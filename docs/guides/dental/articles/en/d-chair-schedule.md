---
guideId: d-chair-schedule
product: dental
locale: en
dir: ltr
status: SOURCE_AUTHORED
riskTier: OPERATIONAL
personas: [coordinator, assistant, dentist]
lastVerified: origin/main@7221308
---

# Book a chair, move a visit and follow the patient through the day

## 1. Outcome

- Who: Front desk books and reschedules; front desk, assistant and clinicians move the visit through check-in, seating and completion.
- Result: The visit sits on one chair at a free time, with its state shown (booked, confirmed, checked in, in chair, completed).

## 2. Where to start

- Path: Schedule
- Open shortcut: `#/schedule`
- On a phone or tablet: The schedule is usable on a tablet; on a phone use the day view and the Book button.

## 3. Before you begin

- At least one active chair exists. An administrator adds chairs in Settings.
- Only free times are offered: the system refuses a chair or dentist double-booking.

## 4. Steps

1. Select **Schedule**.
2. Select **Book a visit**. _(applies when: `perm:dental.front_desk`)_
3. Choose **Patient**. _(applies when: `perm:dental.front_desk`)_
4. Choose **Chair**. _(applies when: `perm:dental.front_desk`)_
5. Fill in **Date**. _(applies when: `perm:dental.front_desk`)_
6. Choose **Minutes**. _(applies when: `perm:dental.front_desk`)_
7. Choose **Pick a time**. Select one of the free times shown. _(applies when: `perm:dental.front_desk`)_
8. Select **Book a visit**. Use the button in the dialog. _(applies when: `perm:dental.front_desk`)_
9. Select **Check in**. Select the visit in the day view first. Then in order: **Confirm** (optional), **Check in**, **Seat in chair**, **Complete visit**. _(applies when: `any(perm:dental.front_desk | perm:dental.assist | perm:dental.plan)`)_
10. Select **Reschedule**. Optional: only while the visit is booked or confirmed. Enter the new start and the minutes. _(applies when: `any(perm:dental.front_desk | perm:dental.assist | perm:dental.plan)`)_

## 5. What can differ for you

- **Calendar view** (`perm:dental.view`): In **Calendar** you can drag a visit to another chair or time, or use **Move**. Unsafe moves are refused with a reason such as **That chair is taken at that time**.
- **No chairs** (`state:chairs=NONE`): The schedule shows **No chairs yet**. **Chairs** in Settings is where an administrator adds one.

## 6. What you should see when it worked

"Saved" appears and the visit shows on the chair column at the chosen time with its state badge.

## 7. Correct, cancel or reverse

- Select the visit, then **Cancel visit** (with a reason; the chair is released and reminders stop) or **No-show** if the patient did not come. **Reschedule** moves a booked visit.

## 8. Common problems

| What you see | Likely reason | Safe next step |
|---|---|---|
| **No free time that day on this chair** | No free time that day on this chair. | Try another day, another chair or a shorter duration. |
| **The dentist is with another patient** | The dentist already has a visit at that time. | Pick another time or another dentist. |

## 9. Related, questions, version

- Related guides: `d-plan-progress`, `d-lab-order`
- Last verified against: origin/main@7221308 (checked against the shipped code and locale resources; local synthetic capture only where a screenshot is listed)
- Feedback: Use the feedback link in the guide panel to report anything that no longer matches the screen.
