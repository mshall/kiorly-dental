---
guideId: d-files
product: dental
locale: en
dir: ltr
status: SOURCE_AUTHORED
riskTier: CLINICAL_RECORD_WRITE
personas: [dentist, hygienist, assistant, coordinator]
lastVerified: origin/main@7221308
---

# Attach photos, X-ray images and documents to a patient

## 1. Outcome

- Who: Clinicians and assistants who may chart; front desk can also upload.
- Result: The file is stored on the patient's record with its kind, teeth and a checksum.

## 2. Where to start

- Path: Patients › <patient> › Images and files
- Open shortcut: `#/patients/<patient ref>/files`
- On a phone or tablet: Works on a phone: the file picker can take a photo or choose one from the gallery.

## 3. Before you begin

- Files must be JPEG, PNG, WebP, PDF, DICOM or STL and no larger than 6 MB.
- Use synthetic or real patient files only inside the practice account where the patient is registered.

## 4. Steps

1. Select **Images and files**.
2. Select **Upload**. _(applies when: `perm:dental.chart`)_
3. Choose **File**. _(applies when: `perm:dental.chart`)_
4. Choose **Kind**. _(applies when: `perm:dental.chart`)_
5. Fill in **Teeth**. Optional: FDI numbers separated by commas, for example 16, 17. _(applies when: `perm:dental.chart`)_
6. Fill in **Note**. _(applies when: `perm:dental.chart`)_
7. Select **Upload**. Use the button inside the dialog. _(applies when: `perm:dental.chart`)_
8. Select **Request imaging**. Optional, only when imaging requests are switched on for your practice. Give a reason; every image needs one. _(applies when: `perm:dental.imaging.request AND flag:dental.imaging`)_

## 5. What can differ for you

- **Imaging switched off** (`!flag:dental.imaging`): The **Request imaging** button is disabled and a notice explains that requests are off. Uploading files still works.
- **Read-only** (`!perm:dental.chart`): You can open and view files but the upload button is hidden.

## 6. What you should see when it worked

The file appears in the table with its kind, teeth and date. Select its name to preview it and see the checksum and size.

## 7. Correct, cancel or reverse

- There is no delete control for files on this screen. If the wrong file was uploaded, upload the correct one with a clear note and tell your practice administrator.

## 8. Common problems

| What you see | Likely reason | Safe next step |
|---|---|---|
| **The file is larger than 6 MB.** | The file is over the size limit. | Export a smaller copy (for example reduce image size) and upload again. |
| **That file type is not accepted.** | The file content is not one of the accepted types, whatever its name says. | Save it as JPEG, PNG, WebP or PDF and try again. |

## 9. Related, questions, version

- Related guides: `d-notes`, `d-chart-record`
- Last verified against: origin/main@7221308 (checked against the shipped code and locale resources; local synthetic capture only where a screenshot is listed)
- Feedback: Use the feedback link in the guide panel to report anything that no longer matches the screen.
