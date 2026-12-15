# Dental Business SaaS billing (FINAL-GAP-12)

**Status:** BUILT / FIXTURE_TESTED (commerce-kernel SoR + Marketplace partner projection)  
**Product:** Kiorly Dental is a Kiorly for Business vertical (ADR-107, launch map `REPO_SERVICE_MAPPING.md` “Dental SaaS”, engine E33 includes Dental).  
**Not invented here:** Egypt public PlanPrice amounts remain operator-published (`NO_ACTIVE_PRICE` until a Kiorly admin sets `plan_prices`). Workspace LLM_HANDOFF still lists Dental SKU publication as open; that is pricing ops, not ownership of the SoR.

## Three money kinds (do not conflate)

| Kind | SoT in this repo | Marketplace / finance use |
|---|---|---|
| **Business SaaS** (org subscription) | `org_subscriptions` × `plan_prices` × `subscription_invoices` via `@kiorly/commerce-kernel` | Signed `GET /api/v1/marketplace/v1/billing-subscriptions` → `kiorly.dental-billing-read-snapshot.v1` / FIN-01 projections |
| **Dental treatment invoices** (patient care) | `invoices` + `ledger_entries` (`money.ts`, Kiorly Pay model A) | Practice billing desk / patient pay — **not** SaaS MRR |
| **Marketplace commissions** | Marketplace settlement (not owned here) | Marketplace ledger `SAAS:*` cash ≠ contracted SaaS |

## Evidence that Dental is a paid SaaS product (not “intentional no-billing”)

1. Commerce-kernel README: products with no subscription yet are **Radiology and Dental** — adopt catalog + SUB-01 tables; activation refuses without price.  
2. Engine registry E33 products include **D** (Dental).  
3. Sibling Radiology already adopted the same kernel pattern.  
4. Marketplace FIN-01 listed Dental as “not discovered” / `DENTAL_SAAS_BILLING_SOR_NOT_DISCOVERED` — missing SoR, not a founder “no recurring product” decision (`DECISIONS.json` has no Dental no-billing approve).  
5. Site redesign: Radiology/Dental beta with **price not set** — means unpublished SKU, not free forever.

## APIs

- Practice: `GET/POST /v1/subscription*`, `POST /v1/admin/plan-prices` (Kiorly admin bearer)  
- Partner HMAC (`KIORLY_PLANS_ADMIN_*` / `KD_PLANS_ADMIN_*`, same family as Pharmacy PlatformAdminHmacGuard):
  - `GET /api/v1/marketplace/v1/billing-subscriptions`, `GET /api/v1/marketplace/v1/adoption-signals` (`DENTAL_VISIT_COMPLETED`)
  - **R10-15 commercial admin:** `GET /api/v1/marketplace/v1/plans`, `POST /api/v1/marketplace/v1/plans/prices` (preview or approved publish; editions `LITE` / `DENTAL_PRO`; never invents Egypt production amounts — FA-11)

Live SaaS charges stay OFF (`KD_BILLING_MODE` mock; `dental.kiorly_pay` launch-locked).
