-- Brand rename at database level (founder, 20 Dec 2026): every column, index and constraint that carries the previous brand spelling takes
-- the Kiorly spelling, and the stored labels follow. Found by pattern in pg_catalog; idempotent.
do $$
declare
  stem text := 'kiorex';
  upper_stem text := 'KIOREX';
  r record;
begin
  for r in select c.relname as rel, a.attname as col from pg_attribute a join pg_class c on c.oid = a.attrelid
           where c.relnamespace = current_schema()::regnamespace and c.relkind = 'r' and a.attnum > 0 and not a.attisdropped and a.attname like '%' || stem || '%' loop
    execute format('alter table %I rename column %I to %I', r.rel, r.col, replace(r.col, stem, 'kiorly'));
  end loop;
  for r in select c.relname as rel, k.conname as con from pg_constraint k join pg_class c on c.oid = k.conrelid
           where c.relnamespace = current_schema()::regnamespace and k.conname like '%' || stem || '%' loop
    execute format('alter table %I rename constraint %I to %I', r.rel, r.con, replace(r.con, stem, 'kiorly'));
  end loop;
  for r in select i.relname as idx from pg_class i where i.relnamespace = current_schema()::regnamespace and i.relkind = 'i' and i.relname like '%' || stem || '%' loop
    execute format('alter index %I rename to %I', r.idx, replace(r.idx, stem, 'kiorly'));
  end loop;
  update inbound_events set source = replace(source, stem, 'kiorly') where source like '%' || stem || '%';
  update invoices set invoice = jsonb_set(invoice, '{source}', to_jsonb(replace(invoice->>'source', upper_stem, 'KIORLY'))) where invoice->>'source' like '%' || upper_stem || '%';
  update vertical_records set data = jsonb_set(data, '{source}', to_jsonb(replace(data->>'source', upper_stem, 'KIORLY'))) where kind = 'feedback' and data->>'source' like '%' || upper_stem || '%';
  -- the pinned @kiorly/vertical-framework 1.15.0 still selects the previous column name of organizations: keep a read-only twin until it is upgraded
  if not exists (select 1 from information_schema.columns where table_name = 'organizations' and column_name = stem) then
    execute format('alter table organizations add column %I text generated always as (kiorly) stored', stem);
  end if;
end $$;
