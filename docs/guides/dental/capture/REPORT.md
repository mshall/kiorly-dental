# Local capture report: Kiorly Dental

Method: the Dental API ran as a real process against a private throwaway Docker Postgres, seeded with the repo's synthetic demo clinic (all values invented). Playwright (headless Chromium, 1360x900) opened the real web app with a development login per role. Tool: `tools/guides/capture.mjs`. Container removed afterwards.

| Capture | Task | Role | Locale | Result |
|---|---|---|---|---|
| d-chart-en / d-chart-ar | d-chart-navigate | dentist | en, ar | CAPTURED |
| d-plan-en / d-plan-ar | d-plan-build | dentist | en, ar | CAPTURED |
| d-billing-en / d-billing-ar | d-billing-balance | billing | en, ar | CAPTURED |

Each has a raw `.png` and an `.annotated.png` with numbered callouts. Callout positions and labels are in `captures.json`; they are read from the real DOM (first visible tabs and buttons), so they mark real controls but are not yet matched one-to-one to guide steps.

Not captured, with reasons:
- Installment schedule: the instalment-plan API has no web screen, so there is nothing to capture (see gap-register.md).
- fr and es: the rollout flags for those languages are off in the local stack; their guides are MACHINE_DRAFT and uncaptured.
- Native staff app: owned elsewhere (JUSTIFIED_NA_IN_THIS_REPO).
- Pixel-level privacy scan: screenshots show only invented demo patients; the text scan of guide files passes (test/guides.test.ts).
