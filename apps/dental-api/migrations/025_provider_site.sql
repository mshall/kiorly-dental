-- V6-B06: the practice's side of its own provider website (not the Marketplace listing). Additive only: three new tables, nothing existing changes.
-- Nothing is served until the practice publishes a profile AND dental.passport_portal (launch-locked, OFF) is on AND the practice is activated (GDN1).
create table if not exists provider_site_profiles (
  org_id text primary key references organizations(id),
  data jsonb not null,
  updated_by text not null, updated_at timestamptz not null default now()
);
-- A practitioner is listed publicly only by their own consent; public_ref is the only id of them that leaves the practice system.
create table if not exists provider_site_listings (
  org_id text not null references organizations(id),
  staff_ref text not null, public_ref text not null,
  data jsonb not null,
  consented_at timestamptz not null, withdrawn_at timestamptz,
  primary key (org_id, staff_ref), unique (org_id, public_ref)
);
-- Holds, confirmed reservations and urgent requests made from the website. contact is personal data given for this request; it is cleared when the request ends unused.
create table if not exists provider_site_reservations (
  org_id text not null references organizations(id),
  id text not null, request_key text not null, request_hash text not null,
  kind text not null check (kind in ('APPOINTMENT','URGENT')),
  branch_id text not null, service_ref text not null, dentist_id text, chair_id text,
  starts_at timestamptz, ends_at timestamptz,
  state text not null check (state in ('HELD','CONFIRMED','CANCELLED','ATTACHED','WAITING','HANDLED')),
  hold_expires_at timestamptz, owner_ref text not null, contact jsonb, appointment_id text,
  created_at timestamptz not null default now(), updated_at timestamptz not null default now(),
  primary key (org_id, id), unique (org_id, request_key)
);
create index if not exists provider_site_reservations_live on provider_site_reservations (org_id, starts_at) where state in ('HELD','CONFIRMED');
alter table provider_site_profiles enable row level security;
alter table provider_site_listings enable row level security;
alter table provider_site_reservations enable row level security;
create policy tenant_isolation on provider_site_profiles using (org_id = current_setting('app.org_id', true)) with check (org_id = current_setting('app.org_id', true));
create policy tenant_isolation on provider_site_listings using (org_id = current_setting('app.org_id', true)) with check (org_id = current_setting('app.org_id', true));
create policy tenant_isolation on provider_site_reservations using (org_id = current_setting('app.org_id', true)) with check (org_id = current_setting('app.org_id', true));
grant select, insert, update on provider_site_profiles, provider_site_listings, provider_site_reservations to kd_app;
