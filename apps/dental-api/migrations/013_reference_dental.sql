-- E20 (engine adoption gap): read-only mirror of the Kiorex-curated DENTAL_PROCEDURE_CURATED reference catalogue (contracts 1.70.0). Additive.
-- Shared reference data, not tenant data: no org_id. The app role reads only; the sync writes as the owner, in one transaction per snapshot.
create table if not exists reference_dental_procedures (
  item_key text primary key, version int not null, status text not null, code text not null, name_en text not null, name_ar text,
  category text not null, tooth_scope text not null, surfaces_required boolean not null default false, payload jsonb not null,
  snapshot_seq bigint not null, source_name text not null, source_as_of text not null, licence_code text not null, updated_at timestamptz not null default now()
);
create index if not exists reference_dental_procedures_code on reference_dental_procedures(code);
create table if not exists reference_catalogue_state (
  kind text primary key, name text not null, name_ar text, licence_code text, attribution_text text not null default '', snapshot_seq bigint not null default 0,
  as_of text, last_attempt_at timestamptz, last_success_at timestamptz, last_error text
);
grant select on reference_dental_procedures, reference_catalogue_state to kd_app;
