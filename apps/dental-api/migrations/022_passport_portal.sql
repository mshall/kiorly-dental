-- PASSPORT_SCALE_01 section 08 (ps-09): the practice's branded public page. Additive only: one new table, no change to an existing one.
-- DRAFT by default; only PUBLISHED rows are ever projected, and only while dental.passport_portal (launch-locked, OFF) is on for the practice.
-- The slug is unique across practices; the public page looks it up with the owner role (no tenant context exists for an anonymous visitor).
create table if not exists passport_portal_profiles (
  org_id text primary key references organizations(id),
  slug text not null unique check (slug ~ '^[a-z0-9][a-z0-9-]{1,38}[a-z0-9]$' and slug !~ '--'),
  status text not null default 'DRAFT' check (status in ('DRAFT','PUBLISHED','UNPUBLISHED')),
  display_name text not null check (length(display_name) between 1 and 120),
  primary_color text not null default '#4338CA' check (primary_color ~ '^#[0-9a-fA-F]{6}$'),
  logo_asset_path text,
  powered_by boolean not null default true,
  services jsonb not null default '[]',
  hours text, directions text, public_contact text,
  allowed_widget_origins text[] not null default '{}',
  return_hosts text[] not null default '{}',
  published_at timestamptz,
  created_at timestamptz not null default now(), updated_at timestamptz not null default now()
);
alter table passport_portal_profiles enable row level security;
create policy tenant_isolation on passport_portal_profiles using (org_id = current_setting('app.org_id', true)) with check (org_id = current_setting('app.org_id', true));
grant select, insert, update on passport_portal_profiles to kd_app;
