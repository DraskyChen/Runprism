create table if not exists evaluation_automations (
  id uuid primary key default gen_random_uuid(),
  evaluator_version_id uuid not null unique
    references evaluator_versions(id) on delete restrict,
  mode text not null check (mode in ('realtime', 'async')),
  selector jsonb not null default '{}'::jsonb,
  sample_rate double precision not null default 1
    check (sample_rate >= 0 and sample_rate <= 1),
  enabled boolean not null default true,
  last_scan_at timestamptz not null default now(),
  created_by_subject text not null,
  created_by_name text not null,
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now()
);

create table if not exists evaluation_automation_executions (
  id uuid primary key default gen_random_uuid(),
  automation_id uuid not null
    references evaluation_automations(id) on delete cascade,
  evaluator_version_id uuid not null
    references evaluator_versions(id) on delete restrict,
  trace_id text not null references traces(trace_id) on delete cascade,
  subject_key text not null,
  trigger_source text not null check (trigger_source in ('online', 'backfill')),
  status text not null default 'pending'
    check (status in ('pending', 'running', 'completed', 'unscorable', 'failed')),
  score double precision check (score is null or (score >= 0 and score <= 1)),
  passed boolean,
  reason text,
  error text,
  attempt_count integer not null default 0,
  created_at timestamptz not null default now(),
  started_at timestamptz,
  completed_at timestamptz,
  unique (automation_id, subject_key)
);

create index if not exists evaluation_automation_executions_pending_idx
  on evaluation_automation_executions (status, created_at);

create index if not exists evaluation_automation_executions_automation_idx
  on evaluation_automation_executions (automation_id, created_at desc);

alter table scores
  add column if not exists evaluation_automation_id uuid
    references evaluation_automations(id) on delete cascade,
  add column if not exists evaluation_automation_execution_id uuid
    references evaluation_automation_executions(id) on delete cascade;

create unique index if not exists scores_automation_execution_idx
  on scores (evaluation_automation_execution_id)
  where evaluation_automation_execution_id is not null;

create index if not exists scores_trace_created_idx
  on scores (trace_id, created_at desc, id desc);
