-- R10-15: PlatformAdmin HMAC plan-price publish metadata (Control Center maker-checker).
-- Additive only. Existing /v1/admin/plan-prices rows keep working; proposal_id is null until a signed publish.
alter table plan_prices add column if not exists proposal_id text;
alter table plan_prices add column if not exists proposed_by text;
create unique index if not exists plan_prices_proposal_uidx on plan_prices (proposal_id) where proposal_id is not null;
