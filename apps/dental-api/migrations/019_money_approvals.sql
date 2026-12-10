-- ADR-113 (additive): refunds and write-offs are requested by one person and approved by another. No amount limits are configured.
create table money_approvals (
  org_id text not null, id text not null, kind text not null check (kind in ('REFUND','WRITE_OFF')), invoice_id text not null,
  amount_minor bigint not null check (amount_minor > 0), currency text not null check (currency ~ '^[A-Z]{3}$'), method text,
  reason text not null, state text not null check (state in ('REQUESTED','APPROVED','REJECTED','USED')),
  requested_by text not null, requested_at timestamptz not null, decided_by text, decided_at timestamptz, used_ref text,
  primary key (org_id, id),
  check (kind <> 'REFUND' or method is not null),
  check (state = 'REQUESTED' or (decided_by is not null and decided_by <> requested_by))
);
create index money_approvals_state on money_approvals (org_id, state, requested_at);
alter table money_approvals enable row level security;
create policy tenant_isolation on money_approvals using (org_id = current_setting('app.org_id', true)) with check (org_id = current_setting('app.org_id', true));
grant select, insert, update on money_approvals to kd_app;
