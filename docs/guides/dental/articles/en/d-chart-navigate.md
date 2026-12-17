---
guideId: d-chart-navigate
product: dental
locale: en
dir: ltr
status: SOURCE_AUTHORED
riskTier: CLINICAL_RECORD_READ
personas: [dentist, hygienist, assistant]
lastVerified: origin/main@7221308
---

# Read a patient's tooth chart and switch tooth numbering

## 1. Outcome

- Who: Dentist, hygienist or dental assistant with access to patient records.
- Result: You can see every recorded finding per tooth and surface, in the numbering system your team uses.

## 2. Where to start

- Path: Patients › <patient> › Chart
- Open shortcut: `#/patients/<patient ref>/chart`
- On a phone or tablet: The chart works on phone and tablet browsers: tap a tooth, then a surface. The table of findings below the chart is the easiest way to read on a small screen.

## 3. Before you begin

- You are signed in and the practice is active (no pending clinical safety review banner).
- The patient is already registered. Registration is a front-desk task.

## 4. Steps

1. Select **Patients**.
2. Fill in **Search**. Type a name, phone or number, then select the patient's name in the list.
3. Select **Chart**.
4. Choose **Tooth numbering**. Pick **FDI**, **Universal** or **Palmer**. This changes how tooth numbers are shown on your screen only.
5. Select a tooth on the chart. Its recorded findings appear in the panel beside the chart.
6. Check **Surfaces**. Surfaces are shown with letters (M, D, B, L, P, O, I). Select a surface on the chart to see it highlighted.
7. Check **Legend**. The legend explains the colours and symbols.
8. Check **Findings as a table**. Use the table for a plain-text view of all findings.

## 5. What can differ for you

- **Read-only** (`!perm:dental.chart`): You can look but not change anything. Chart controls for adding findings are not shown.
- **Signed examination** (`state:exam=SIGNED`): A signed examination is sealed: **This examination is signed and cannot be changed. Start a new examination or amend it with a reason.**
- **No examination yet** (`state:exam=NONE`): The chart shows **No examination yet**. A clinician starts the first one (see the recording guide).

## 6. What you should see when it worked

The chart opens with the version number and the signed or draft status of the latest examination, and your chosen numbering is applied to every tooth label.

## 7. Correct, cancel or reverse

- Nothing is changed by reading. To go back to your usual numbering, pick it again in the same control.

## 8. Common problems

| What you see | Likely reason | Safe next step |
|---|---|---|
| **You do not have permission for this.** | Your role does not include this action. | Ask your practice administrator to check your access. |
| The 3D view is missing | The 3D detail is optional and may be unavailable on this device. | Use the chart and the table: they are the record. |

## 9. Related, questions, version

- Related guides: `d-chart-record`, `d-plan-build`
- **How do I read FDI numbers?** Two digits: the first is the quadrant (1 upper right, 2 upper left, 3 lower left, 4 lower right of the patient), the second counts from the middle line.
- Last verified against: origin/main@7221308 (checked against the shipped code and locale resources; local synthetic capture only where a screenshot is listed)
- Feedback: Use the feedback link in the guide panel to report anything that no longer matches the screen.
