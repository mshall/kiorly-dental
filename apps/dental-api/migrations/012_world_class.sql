-- Wave 2 world-class rows (additive only). One generic, tenant-scoped record table for the new shared-module aggregates (booking holds, forms,
-- instalment plans, insurance records, inventory events, equipment maintenance, feedback, data requests, referrals, waitlist, telehealth, templates,
-- provider split rules, image annotations). Row level security as on every tenant table; the application role cannot delete.
create table vertical_records (
  org_id text not null references organizations(id), kind text not null, id text not null, patient_ref text, state text,
  data jsonb not null, rv int not null default 1, created_at timestamptz not null default now(), updated_at timestamptz not null default now(),
  primary key (org_id, kind, id)
);
create index vertical_records_kind on vertical_records(org_id, kind, created_at);
create index vertical_records_patient on vertical_records(org_id, patient_ref) where patient_ref is not null;
alter table vertical_records enable row level security;
create policy tenant_isolation on vertical_records using (org_id = current_setting('app.org_id', true)) with check (org_id = current_setting('app.org_id', true));
grant select, insert, update on vertical_records to kd_app;
-- D02: alternative plans for one decision (option A, B, C).
alter table plans add column option_group text;
alter table plans add column option_label text;
-- D04: the dentist whose work an invoice is (production and split statements).
alter table invoices add column provider_ref text;
-- S26: files can live in the object store; the database keeps only the key (bytes stay here when no store is configured).
alter table attachments add column object_key text;
alter table attachments alter column data drop not null;
