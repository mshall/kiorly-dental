# Agent rules for kiorly-dental

1. Layers: the Dental domain engine (`packages/dental-domain`) imports only itself, node builtins and KVF (`@kiorly/vertical-framework`). Infrastructure (database, HTTP, cloud SDKs) lives in `apps/dental-api`. `npm run test:arch` enforces it.
2. Shared code comes from versioned packages in `vendor/`, never a copy: `@kiorly/engines`, `@kiorly/contracts`, `@kiorly/pay-contract`, `@kiorly/erx-core`, `@kiorly/flag-snapshot` (signed flag snapshot consumer; slim pack built from kiorly-backend-components with `tools/pack-slim.mjs`, see `docs/service-separation/LKG_FLAG_CACHE_AND_MARKETPLACE_CALLS.md`) and `@kiorly/vertical-framework` (packed from kiorly-radiology with `npm run pack:kvf` there; it also carries the shared staff web design system under `web/`). To change KVF, change it in kiorly-radiology, bump its version, pack it and update the pin here. Nothing here imports a Radiology package.
3. Safety: software flags, credentialed humans decide; clinical AI stays DISABLED; never claim hardware, vendor or regulator validation; payment never gates clinical state; no PHI in events. Every `dental.*` flag stays OFF by default (including `dental.kiorly_pay`).
4. Synthetic data only. kx-test releases go through GitHub Actions Deploy to kx-test (not laptop deploy.sh), no secrets, no tax-authority code (ADR-011). Additive migrations only. A rule exception needs an ADR first.
5. GitHub Actions `ci` is the gate — push without a full local browser/e2e stack. Fix known-red tests you touched. Optional laptop mirror: `npm run ci:test` (or `KX_REQUIRE_BROWSER=1 npm test`). Commits end with the Co-Authored-By trailer.

<!-- kiorly-handoff:begin -->
## Kiorly and Kiorly: read the workspace handoff first
- Start with `_docs/LLM_HANDOFF.md` in the workspace repo `mshall/kiorly-workspace` (canonical handoff), then its `AGENT_ONBOARDING_PROMPT.md`, and the engine, event and flow registries in `platform/traceability/`.
- This repo: Kiorly Dental. Push to `main` (omit `[skip ci]`) → green `ci` → **Deploy to kx-test**; if dark-axe CI is red, **workflow_dispatch**. Do not run local `ci:test` / Orthanc-less full e2e as a push tax. Map: workspace `_docs/environments/GITHUB_ACTIONS_KX_TEST_DEPLOY.md`. On-demand: `npm run ci:test`.
- Rules: no laptop AWS deploy polls, no real credentials or PHI, providers stay mock, never touch Dr Ahmed's live data, additive migrations, evidence labels only, fetch and rebase before pushing, never force-push.
<!-- kiorly-handoff:end -->

## Founder decision governance (permanent, founder policy 23 Dec 2026; binding for every agent)
- Canonical text: [`_docs/governance/FOUNDER_DECISION_GOVERNANCE.md`](https://github.com/mshall/kiorly-clinic/blob/main/_docs/governance/FOUNDER_DECISION_GOVERNANCE.md) in `mshall/kiorly-clinic`; register: `_docs/architecture-hardening/FOUNDER_PENDING_DECISIONS.md` there.
- Decide routine reversible engineering choices yourself inside approved architecture, quality, security and financial policy; do not escalate them.
- Founder approval is mandatory for: material security policy changes, privileged infrastructure access changes, new financial commitments, production launch authorization, material commercial strategy changes, regulatory or clinical risk acceptance, irreversible infrastructure or data deletion, material weakening of quality or security controls.
- A pending decision blocks only its dependent workstream; independent work continues.
- Register statuses: Approved, Pending Approval, In Progress, Implemented, Verified, Closed, Blocked. Founder approval alone never means implemented; closing needs measurable evidence and independent verification.
- Never expose root credentials, MFA codes or unrestricted admin sessions to agents.
