create table if not exists replay_targets (
  id uuid primary key default gen_random_uuid(),
  project_id uuid not null references projects(id) on delete cascade,
  name text not null,
  provider text not null,
  base_url text not null,
  encrypted_api_key text,
  api_key_preview text,
  allowed_models text[] not null default '{}',
  default_model text not null,
  daily_request_limit integer not null default 50,
  daily_budget_micros bigint,
  traffic_tag text not null default 'runprism_replay',
  enabled boolean not null default true,
  created_by_subject text not null,
  created_by_name text not null,
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now(),
  constraint replay_targets_daily_limit_check check (daily_request_limit > 0),
  constraint replay_targets_daily_budget_check check (
    daily_budget_micros is null or daily_budget_micros >= 0
  )
);

create index if not exists replay_targets_project_idx
  on replay_targets (project_id, updated_at desc, id desc);

create table if not exists replay_runs (
  id uuid primary key default gen_random_uuid(),
  project_id uuid not null references projects(id) on delete cascade,
  target_id uuid references replay_targets(id) on delete set null,
  target_name text not null,
  source_trace_id text,
  source_span_id text,
  actor_subject text not null,
  actor_name text not null,
  traffic_tag text not null default 'runprism_replay',
  provider text not null,
  base_url text not null,
  model text not null,
  request_summary jsonb not null default '{}'::jsonb,
  status text not null,
  error_message text,
  latency_ms integer not null default 0,
  input_tokens integer,
  output_tokens integer,
  cached_input_tokens integer,
  cost_micros bigint,
  currency text not null default 'USD',
  finish_reason text,
  created_at timestamptz not null default now(),
  constraint replay_runs_status_check check (status in ('completed', 'failed'))
);

create index if not exists replay_runs_project_created_idx
  on replay_runs (project_id, created_at desc, id desc);

create index if not exists replay_runs_target_created_idx
  on replay_runs (project_id, target_id, created_at desc);
