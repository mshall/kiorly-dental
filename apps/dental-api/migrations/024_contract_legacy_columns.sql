-- CONTRACT step of the Kiorly rename (framework 2.0.0 reads only the Kiorly names): drop the old-spelled columns that migration 023
-- left beside the new ones (organizations / patient_links), and the mirror trigger and function. Idempotent; found by pattern in pg_catalog.
drop trigger if exists organizations_mirror_kiorly_trg on organizations;
drop function if exists organizations_mirror_kiorly() cascade;
do $$
declare r record; stem text := 'kiorex';
begin
  for r in select t.tgrelid::regclass::text as rel, t.tgname as trg from pg_trigger t where not t.tgisinternal and t.tgname like '%' || stem || '%' loop
    execute format('drop trigger if exists %I on %s', r.trg, r.rel);
  end loop;
  for r in select p.proname as fn from pg_proc p where p.pronamespace = current_schema()::regnamespace and p.proname like '%' || stem || '%' loop
    execute format('drop function if exists %I() cascade', r.fn);
  end loop;
  for r in select c.relname as rel, a.attname as col from pg_attribute a join pg_class c on c.oid = a.attrelid
           where c.relnamespace = current_schema()::regnamespace and c.relkind = 'r' and a.attnum > 0 and not a.attisdropped and a.attname like '%' || stem || '%' loop
    execute format('alter table %I drop column %I cascade', r.rel, r.col);
  end loop;
end $$;
