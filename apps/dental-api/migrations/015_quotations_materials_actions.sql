-- V4.2: financial quotations, material traceability, lab-case costs and the business action center (additive only). Row level security on every table;
-- the application role cannot delete. Money is whole minor units. The database itself keeps quotations and traceability records immutable.

-- A quotation is the financial arrangement offered for a treatment plan. It is separate from the patient's clinical acceptance of the plan and from clinical
-- consent: accepting one records a money decision only. Content never changes; a new price means a new version.
create table quotations (
  org_id text not null references organizations(id), id text not null, plan_id text not null, patient_ref text not null, version int not null check (version > 0),
  currency text not null check (currency ~ '^[A-Z]{3}$'), lines jsonb not null, total_minor bigint not null check (total_minor >= 0),
  price_list_version int not null, plan_digest text not null, digest text not null,
  status text not null default 'ISSUED' check (status in ('ISSUED','ACCEPTED','DECLINED','SUPERSEDED','WITHDRAWN')),
  valid_until date not null, issued_by text not null, issued_at timestamptz not null, decision jsonb, decided_at timestamptz, rv int not null default 1,
  primary key (org_id, id), unique (org_id, plan_id, version),
  foreign key (org_id, plan_id) references plans(org_id, id), foreign key (org_id, patient_ref) references patients(org_id, patient_ref)
);
create unique index quotations_one_open on quotations(org_id, plan_id) where status in ('ISSUED','ACCEPTED');
create index quotations_patient on quotations(org_id, patient_ref, issued_at);

create function guard_quotation() returns trigger language plpgsql as $$
begin
  if tg_op = 'DELETE' then raise exception 'quotations are never deleted' using errcode = '23514'; end if;
  if (new.org_id, new.id, new.plan_id, new.patient_ref, new.version, new.currency, new.lines, new.total_minor, new.price_list_version, new.plan_digest, new.digest, new.valid_until, new.issued_by, new.issued_at)
     is distinct from (old.org_id, old.id, old.plan_id, old.patient_ref, old.version, old.currency, old.lines, old.total_minor, old.price_list_version, old.plan_digest, old.digest, old.valid_until, old.issued_by, old.issued_at)
    then raise exception 'quotation content is immutable' using errcode = '23514'; end if;
  if old.status <> new.status and not (old.status = 'ISSUED' and new.status in ('ACCEPTED','DECLINED','SUPERSEDED','WITHDRAWN')) and not (old.status = 'ACCEPTED' and new.status = 'SUPERSEDED')
    then raise exception 'quotation status % cannot become %', old.status, new.status using errcode = '23514'; end if;
  if old.decision is not null and new.decision is distinct from old.decision then raise exception 'a quotation decision is immutable' using errcode = '23514'; end if;
  return new;
end $$;
create trigger quotations_guard before update or delete on quotations for each row execute function guard_quotation();

-- Material traceability: a received lot, and every use of it on a patient.
create table material_lots (
  org_id text not null references organizations(id), id text not null,
  kind text not null check (kind in ('RESTORATIVE','IMPLANT','GRAFT','ANAESTHETIC','CEMENT','PROSTHETIC','OTHER')),
  name text not null, manufacturer text not null, reference text not null, lot text not null, expiry date,
  unit_cost_minor bigint check (unit_cost_minor >= 0), currency text not null check (currency ~ '^[A-Z]{3}$'), qty_received int not null check (qty_received > 0),
  status text not null default 'ACTIVE' check (status in ('ACTIVE','RECALLED')), recall_reason text, recalled_at timestamptz,
  created_by text not null, created_at timestamptz not null, rv int not null default 1,
  primary key (org_id, id), unique (org_id, manufacturer, reference, lot),
  check (status <> 'RECALLED' or recall_reason is not null)
);
create table material_usages (
  org_id text not null references organizations(id), id text not null, lot_id text not null, patient_ref text not null,
  plan_id text, item_id text, work_order_id text, tooth int, qty int not null check (qty > 0),
  unit_cost_minor bigint, currency text not null, used_by text not null, used_at timestamptz not null,
  primary key (org_id, id),
  foreign key (org_id, lot_id) references material_lots(org_id, id), foreign key (org_id, patient_ref) references patients(org_id, patient_ref)
);
create index material_usages_lot on material_usages(org_id, lot_id);
create index material_usages_item on material_usages(org_id, plan_id, item_id);

create function guard_material_lot() returns trigger language plpgsql as $$
begin
  if tg_op = 'DELETE' then raise exception 'material lots are never deleted' using errcode = '23514'; end if;
  if (new.org_id, new.id, new.kind, new.name, new.manufacturer, new.reference, new.lot, new.expiry, new.unit_cost_minor, new.currency, new.qty_received, new.created_by, new.created_at)
     is distinct from (old.org_id, old.id, old.kind, old.name, old.manufacturer, old.reference, old.lot, old.expiry, old.unit_cost_minor, old.currency, old.qty_received, old.created_by, old.created_at)
    then raise exception 'a received lot is immutable except for its recall state' using errcode = '23514'; end if;
  if old.status = 'RECALLED' and new.status <> 'RECALLED' then raise exception 'a recall cannot be undone' using errcode = '23514'; end if;
  return new;
end $$;
create trigger material_lots_guard before update or delete on material_lots for each row execute function guard_material_lot();

-- The database refuses a use from a recalled or expired lot, or beyond the quantity received, even if the application forgot to check. The lot row is locked.
create function guard_material_usage() returns trigger language plpgsql as $$
declare l material_lots%rowtype; used bigint;
begin
  if tg_op <> 'INSERT' then raise exception 'material use is append-only' using errcode = '23514'; end if;
  select * into l from material_lots where org_id = new.org_id and id = new.lot_id for update;
  if not found then raise exception 'unknown lot' using errcode = '23503'; end if;
  if l.status = 'RECALLED' then raise exception 'lot is recalled' using errcode = '23514'; end if;
  if l.expiry is not null and new.used_at::date > l.expiry then raise exception 'lot is expired' using errcode = '23514'; end if;
  select coalesce(sum(qty), 0) into used from material_usages where org_id = new.org_id and lot_id = new.lot_id;
  if used + new.qty > l.qty_received then raise exception 'more than the received quantity' using errcode = '23514'; end if;
  return new;
end $$;
create trigger material_usages_guard before insert or update or delete on material_usages for each row execute function guard_material_usage();

-- What a case cost the practice outside materials (the outside laboratory's price). Append-only: a correction is a new entry with a reason.
create table case_costs (
  org_id text not null references organizations(id), id text not null, work_order_id text, plan_id text not null, item_id text not null,
  cost_minor bigint not null check (cost_minor <> 0), currency text not null check (currency ~ '^[A-Z]{3}$'), reason text,
  recorded_by text not null, recorded_at timestamptz not null,
  primary key (org_id, id), foreign key (org_id, plan_id) references plans(org_id, id),
  check (cost_minor > 0 or reason is not null)
);
create index case_costs_item on case_costs(org_id, plan_id, item_id);
create function guard_append_only() returns trigger language plpgsql as $$ begin raise exception '% is append-only', tg_table_name using errcode = '23514'; end $$;
create trigger case_costs_guard before update or delete on case_costs for each row execute function guard_append_only();

-- Business action center: issues detected from the practice's own records, and what was done about them (engines business-metrics action lifecycle).
create table action_items (
  org_id text not null references organizations(id), id text not null, rule text not null,
  category text not null check (category in ('financial','operational','inventory','customer','quality_safety')), severity text not null check (severity in ('P0','P1','P2')),
  subject_type text not null, subject_id text not null, patient_ref text,
  status text not null check (status in ('DETECTED','UNDER_REVIEW','ASSIGNED','APPROVAL_REQUIRED','APPROVED','IN_PROGRESS','COMPLETED','VERIFIED','DISMISSED','REOPENED')),
  assigned_to text, dismissed_by_user boolean not null default false, evidence jsonb not null default '{}', impact_minor bigint, currency text,
  first_detected_at timestamptz not null, last_detected_at timestamptz not null, updated_at timestamptz not null, rv int not null default 1,
  primary key (org_id, id)
);
create index action_items_status on action_items(org_id, status, severity);
create table action_events (
  id bigserial primary key, org_id text not null references organizations(id), action_id text not null, from_status text, to_status text not null,
  actor text not null, note text, at timestamptz not null
);
create trigger action_events_guard before update or delete on action_events for each row execute function guard_append_only();

alter table quotations enable row level security;
alter table material_lots enable row level security;
alter table material_usages enable row level security;
alter table case_costs enable row level security;
alter table action_items enable row level security;
alter table action_events enable row level security;
create policy tenant_isolation on quotations using (org_id = current_setting('app.org_id', true)) with check (org_id = current_setting('app.org_id', true));
create policy tenant_isolation on material_lots using (org_id = current_setting('app.org_id', true)) with check (org_id = current_setting('app.org_id', true));
create policy tenant_isolation on material_usages using (org_id = current_setting('app.org_id', true)) with check (org_id = current_setting('app.org_id', true));
create policy tenant_isolation on case_costs using (org_id = current_setting('app.org_id', true)) with check (org_id = current_setting('app.org_id', true));
create policy tenant_isolation on action_items using (org_id = current_setting('app.org_id', true)) with check (org_id = current_setting('app.org_id', true));
create policy tenant_isolation on action_events using (org_id = current_setting('app.org_id', true)) with check (org_id = current_setting('app.org_id', true));
grant select, insert, update on quotations, material_lots, action_items to kd_app;
grant select, insert on material_usages, case_costs, action_events to kd_app;
grant usage on sequence action_events_id_seq to kd_app;
