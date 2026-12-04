# Agent rules for kiorly-dental

1. Layers: the Dental domain engine (`packages/dental-domain`) imports only itself, node builtins and KVF (`@kiorly/vertical-framework`). Infrastructure (database, HTTP, cloud SDKs) lives in `apps/dental-api`. `npm run test:arch` enforces it.
2. Shared code comes from versioned packages in `vendor/`, never a copy: `@kiorex/engines`, `@kiorex/contracts`, `@kiorex/pay-contract`, `@kiorex/erx-core` and `@kiorly/vertical-framework` (packed from kiorly-radiology with `npm run pack:kvf` there; it also carries the shared staff web design system under `web/`). To change KVF, change it in kiorly-radiology, bump its version, pack it and update the pin here. Nothing here imports a Radiology package.
3. Safety: software flags, credentialed humans decide; clinical AI stays DISABLED; never claim hardware, vendor or regulator validation; payment never gates clinical state; no PHI in events. Every `dental.*` flag stays OFF by default (including `dental.kiorly_pay`).
4. Synthetic data only. No deploy from this repository (the kx-test release is run by the workspace deploy script), no secrets, no tax-authority code (ADR-011). Additive migrations only. A rule exception needs an ADR first.
5. Run `npm run typecheck` and `npm test` (must stay green; browser tests with `KX_REQUIRE_BROWSER=1`) before committing. Commits end with the Co-Authored-By trailer.

<!-- kiorex-handoff:begin -->
## Kiorex and Kiorly: read the workspace handoff first
- Start with `_docs/LLM_HANDOFF.md` in the workspace repo `mshall/kiorex-workspace` (canonical handoff), then its `AGENT_ONBOARDING_PROMPT.md`, and the engine, event and flow registries in `platform/traceability/`.
- This repo: Kiorly Dental (GA; base capabilities on by default; per-practice GDN1 activation by a Kiorly admin; vendor, counsel and regulator flags OFF). Split out of kiorly-radiology on 4 Dec 2026 (the workspace ADR on the dental repository split supersedes ADR-095's placement). `npm test`, `npm run test:arch`, `npm run e2e:stack`.
- Rules: no deploy, no real credentials or PHI, providers stay mock, never touch Dr Ahmed's live data, additive migrations, evidence labels only (BUILT, FIXTURE_TESTED, DEPLOYED, UNVERIFIED...), fetch and rebase before pushing, never force-push.
<!-- kiorex-handoff:end -->
