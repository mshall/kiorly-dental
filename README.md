# Kiorly Dental

Kiorly Dental Management (Kiorly DM): the Kiorly Dental Engine (KDE), the Dental API and the Dental staff web workspace. Status **GA** (available): every base capability is on by default; each practice opens for patient and clinical work once a Kiorly admin records gate GDN1 (a credentialed dentist's clinical safety review) for it, and shows "pending clinical safety review" until then. Vendor-, counsel- and regulator-dependent flags stay OFF and launch-locked. Split out of `kiorly-radiology` on 4 Dec 2026 with its git history (the workspace ADR on the dental repository split supersedes the ADR-095 placement). Agent rules: `AGENTS.md`. Workspace docs: `kiorly-v2/_docs/dental/`.

| Path | What |
|---|---|
| `packages/dental-domain` | KDE: FDI/Universal/Palmer numbering, surface odontogram with sealed versioned snapshots, six-site perio, treatment plans (clinical, payment and insurance as separate machines), specialty records, lab work orders, sterilization and recall, chairs and equipment, Egypt localization, config, manifest. Pure TypeScript, no I/O. |
| `apps/dental-api` | Node HTTP API over PostgreSQL (row level security on every tenant table): gates (flags off = writes 403, reads still work), chair exclusion constraint, outbox, hash-chained audit, four modes, Kiorly Passport staff sign-in, Kiorly Pay client (`dental.kiorly_pay`, OFF; model A standalone merchants only), communications through the Kiorly MessagingHub (ADR-101), patient routes (`/v1/me/*`) and the Kiorly service plane (`/v1/service/pay/*`). |
| `apps/dental-web` | Static staff workspace served at `/app/` (strict CSP, no inline script). |
| `test/` | Architecture fitness, pins of the versioned packages, checkout integrity, shared design system, engine fitness. |
| `scripts/e2e-private-stack.ts` | Black-box E2E: the API as a real process on a throwaway database. |

## Shared pieces (versioned, not copied)

`vendor/` holds the pinned tarballs: `@kiorly/engines` 0.13.1, `@kiorly/contracts` 1.70.0, `@kiorly/pay-contract` 1.3.0, `@kiorly/erx-core` 0.4.0, `@kiorly/flag-snapshot` 0.3.0 (slim pack of kiorly-backend-components, `docs/service-separation/LKG_FLAG_CACHE_AND_MARKETPLACE_CALLS.md`) and `@kiorly/vertical-framework` (KVF) 1.11.0. KVF is owned by kiorly-radiology and packed there (`npm run pack:kvf`); its `web/` folder carries the shared Kiorly staff design system (`kiorly-ui.css`, `theme.js`, `passport-pkce.js`, brand fonts), which the API's static handler and the web image serve from the package. `test/pins.test.ts` checks every pin.

## World-class rows (wave 2, 4 Dec 2026)

Multi-chair drag-and-drop calendar (`#/calendar`), plan options A to D, unscheduled-treatment worklist and case acceptance, dentist split statements, image annotations, perio trend and chart list, lab readiness, prescription templates, and the practice hub (`#/practice`: worklist, key figures with CSV, stock, waitlist, data requests). Shared rows run on KVF 1.4.0 and `@kiorly/engines` 0.12.0, not local copies: booking holds, waitlist, forms, instalments, KPIs, equipment and downtime, referrals, QR check-in (KVF); insurance (MANUAL or MOCK only), recalls, feedback, inventory, credentials, telehealth (mock video), accountant export (no tax filing), data requests, object store (engines). The audit-chain store, outbox emit and contract port come from KVF too. Flags are the contracts 1.56.0 Module flags (`dental.*`, ON); live payments, dictation, controlled drugs, eRx legal validity and human-gated items stay OFF. Nothing is sent from here: messages are planned and go through the MessagingHub.

## Run

```bash
npm ci --ignore-scripts
npm run typecheck
npm run test:unit                        # domain + architecture, no database
KD_TEST_ADMIN_URL=postgres://postgres:postgres@localhost:5433/postgres npm run test:integration   # a private PostgreSQL; browser tests need Playwright and axe-core (KX_REQUIRE_BROWSER=1 makes them required, AXE_CORE_PATH points at axe.min.js)
E2E_ADMIN_URL=postgres://postgres:postgres@localhost:5433/postgres npm run e2e:stack
npm run prepush                          # before every push: the same steps as CI (typecheck, unit, integration with the browser required, private stack, pay compatibility)
KD_MODE=simulated DATABASE_URL=postgres://… KD_TOKEN_SECRET=<32+ chars> node apps/dental-api/src/main.ts   # simulated adapters, nothing leaves the machine
```

Environment variable names: `.env.example` (names only, never values). Images: `apps/dental-api/Dockerfile` (API, port 4700) and `apps/dental-web/Dockerfile` (nginx, port 8080, proxies the API on the same origin). CI: `ci.yml` (typecheck, unit, integration on PostgreSQL, browser, E2E), `checkout-integrity.yml`, `pay-compat.yml`, weekly `security-scan.yml` (gitleaks, semgrep, npm audit). No workflow deploys.

## Not done here (needs a human or vendor)

Passport client registration for `kiorly-dental-web`, real Kiorly Pay merchants and keys, MessagingHub product key, consent wording review, any live deployment. Wave 2: an object-store bucket and malware scanner per environment (attachments stay in the database until then), counsel-approved retention periods, form legal reviews, dental-lead review of the prescription templates, real payer adapters, a video provider; the staff-app perio grid and staff-app screens (D06, D07) live in the kiorly repo. See `kiorly-v2/_docs/dental/DENTAL_STATUS.md`.
