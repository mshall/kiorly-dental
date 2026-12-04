-- E10 (engine adoption gap): blind-index tokens of a patient's identifiers (@kiorex/patient-identity blindIndex: HMAC-SHA256 keyed per deployment).
-- The raw national id is never stored; a phone token allows look-up by number. Additive; row-level secured like every tenant table.
create table if not exists patient_identity_tokens (
  org_id text not null references organizations(id), patient_ref text not null, purpose text not null check (purpose in ('nid','mobile')), token text not null,
  created_at timestamptz not null default now(), primary key (org_id, patient_ref, purpose)
);
create index if not exists patient_identity_tokens_lookup on patient_identity_tokens(org_id, purpose, token);
alter table patient_identity_tokens enable row level security;
create policy tenant_isolation on patient_identity_tokens using (org_id = current_setting('app.org_id', true)) with check (org_id = current_setting('app.org_id', true));
grant select, insert, update, delete on patient_identity_tokens to kd_app;
