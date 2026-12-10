alter table patients add column if not exists dob_precision text not null default 'DAY' check (dob_precision in ('DAY','MONTH','YEAR','ESTIMATED'));
