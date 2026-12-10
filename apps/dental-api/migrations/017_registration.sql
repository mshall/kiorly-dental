-- V4.3 s21: what the registration policy found when the patient was registered (workflow, level, provisional, missing). Additive only.
alter table patients add column if not exists registration jsonb;
