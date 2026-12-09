alter table evaluation_automation_executions
  drop constraint if exists evaluation_automation_executions_automation_id_subject_key_key,
  add column if not exists deep_review_rule_id uuid,
  add column if not exists source_execution_id uuid,
  add column if not exists judge_model text,
  add column if not exists prompt_content_ref text,
  add column if not exists response_content_ref text,
  add column if not exists input_tokens integer,
  add column if not exists output_tokens integer,
  add column if not exists cost_micros bigint;

alter table evaluation_automation_executions
  drop constraint if exists evaluation_automation_executions_trigger_source_check;

alter table evaluation_automation_executions
  add constraint evaluation_automation_executions_trigger_source_check
  check (trigger_source in ('online', 'backfill', 'deep_review'));

create table if not exists evaluation_deep_review_rules (
  id uuid primary key default gen_random_uuid(),
  source_automation_id uuid not null
    references evaluation_automations(id) on delete cascade,
  evaluator_version_id uuid not null
    references evaluator_versions(id) on delete restrict,
  trigger_on text not null check (trigger_on in ('failed', 'unscorable')),
  sample_rate double precision not null default 1
    check (sample_rate >= 0 and sample_rate <= 1),
  enabled boolean not null default true,
  created_by_subject text not null,
  created_by_name text not null,
  created_at timestamptz not null default now(),
  unique (source_automation_id, evaluator_version_id)
);

alter table evaluation_automation_executions
  add constraint evaluation_automation_executions_deep_review_rule_id_fkey
  foreign key (deep_review_rule_id)
  references evaluation_deep_review_rules(id) on delete cascade;

alter table evaluation_automation_executions
  add constraint evaluation_automation_executions_source_execution_id_fkey
  foreign key (source_execution_id)
  references evaluation_automation_executions(id) on delete cascade;

alter table evaluation_automation_executions
  add constraint evaluation_automation_executions_subject_unique
  unique (automation_id, evaluator_version_id, subject_key);

create index if not exists evaluation_deep_review_rules_source_idx
  on evaluation_deep_review_rules (source_automation_id, created_at desc);
