-- Founder rule 20 Dec 2026: every legacy-brand name becomes Kiorly. ADDITIVE and idempotent: new columns are added beside the old ones
-- (values copied, old columns stay unused: no rename, no data loss), stored labels are rewritten only where a row still carries the old one.
alter table organizations add column if not exists kiorly text not null default 'DISCONNECTED';
update organizations set kiorly = kiorex where kiorex = 'CONNECTED' and kiorly <> 'CONNECTED';
alter table organizations drop constraint if exists organizations_kiorly_check;
alter table organizations add constraint organizations_kiorly_check check (kiorly in ('CONNECTED','DISCONNECTED'));

alter table patient_links add column if not exists kiorly_user_ref text;
update patient_links set kiorly_user_ref = kiorex_user_ref where kiorly_user_ref is null;
-- the primary key moves to the new column (the old column stays, nullable, unused); guarded so a second run is a no-op
do $$
begin
  if exists (select 1 from information_schema.columns where table_name = 'patient_links' and column_name = 'kiorex_user_ref' and is_nullable = 'NO') then
    alter table patient_links drop constraint patient_links_pkey;
    alter table patient_links alter column kiorly_user_ref set not null;
    alter table patient_links add primary key (org_id, kiorly_user_ref, patient_ref);
    alter table patient_links alter column kiorex_user_ref drop not null;
  end if;
end $$;

update inbound_events s set source = 'kiorly' where source = 'kiorex' and not exists (select 1 from inbound_events t where t.org_id = s.org_id and t.source = 'kiorly' and t.event_id = s.event_id);
update invoices set invoice = jsonb_set(invoice, '{source}', '"KIORLY"') where invoice->>'source' = 'KIOREX';
update vertical_records set data = jsonb_set(data, '{source}', '"KIORLY_SURVEY"') where kind = 'feedback' and data->>'source' = 'KIOREX_SURVEY';

-- The pinned @kiorly/vertical-framework 1.15.0 still reads organizations.kiorex (outbox routing). Mirror the Kiorly column into it so both agree;
-- dropped with the framework 2.0.0 cutover (a separate PR).
create or replace function organizations_mirror_kiorly() returns trigger language plpgsql as $f$
begin
  new.kiorex := new.kiorly;
  return new;
end $f$;
drop trigger if exists organizations_mirror_kiorly_trg on organizations;
create trigger organizations_mirror_kiorly_trg before insert or update of kiorly on organizations for each row execute function organizations_mirror_kiorly();
update organizations set kiorex = kiorly where kiorex <> kiorly;
