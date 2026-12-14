create table if not exists projects (
  id uuid primary key default gen_random_uuid(),
  slug text not null,
  name text not null,
  created_at timestamptz not null default now(),
  constraint projects_slug_unique unique (slug),
  constraint projects_slug_nonempty check (length(trim(slug)) > 0),
  constraint projects_name_nonempty check (length(trim(name)) > 0)
);

insert into projects (id, slug, name)
values (
  '00000000-0000-4000-8000-000000000001',
  'default',
  'Default'
)
on conflict (id) do nothing;

alter table sessions
  add column if not exists project_id uuid not null
    default '00000000-0000-4000-8000-000000000001'
    references projects(id) on delete restrict;
alter table sessions drop constraint if exists sessions_pkey;
alter table sessions add primary key (project_id, session_id);
create index if not exists sessions_project_last_seen_idx
  on sessions (project_id, last_seen_at desc, session_id);

alter table traces
  add column if not exists project_id uuid not null
    default '00000000-0000-4000-8000-000000000001'
    references projects(id) on delete restrict;
create index if not exists traces_project_start_idx
  on traces (project_id, start_time desc, trace_id);
create index if not exists traces_project_status_idx
  on traces (project_id, environment, run_status, start_time desc);
create index if not exists traces_project_session_idx
  on traces (project_id, session_id, start_time desc);

create table if not exists trace_ownership (
  trace_id text primary key,
  project_id uuid not null references projects(id) on delete restrict,
  created_at timestamptz not null default now()
);
insert into trace_ownership (trace_id, project_id)
select trace_id, project_id from traces
on conflict (trace_id) do nothing;

alter table ingest_batches
  add column if not exists project_id uuid not null
    default '00000000-0000-4000-8000-000000000001'
    references projects(id) on delete restrict;
alter table ingest_rejects
  add column if not exists project_id uuid not null
    default '00000000-0000-4000-8000-000000000001'
    references projects(id) on delete restrict;
alter table content_objects
  add column if not exists project_id uuid not null
    default '00000000-0000-4000-8000-000000000001'
    references projects(id) on delete restrict;
alter table content_access_log
  add column if not exists project_id uuid not null
    default '00000000-0000-4000-8000-000000000001'
    references projects(id) on delete restrict,
  add column if not exists actor_type text not null default 'human'
    check (actor_type in ('human', 'token')),
  add column if not exists token_id uuid;

alter table feedback
  add column if not exists project_id uuid not null
    default '00000000-0000-4000-8000-000000000001'
    references projects(id) on delete restrict;
alter table trace_reviews
  add column if not exists project_id uuid not null
    default '00000000-0000-4000-8000-000000000001'
    references projects(id) on delete restrict;
alter table trace_candidate_dismissals
  add column if not exists project_id uuid not null
    default '00000000-0000-4000-8000-000000000001'
    references projects(id) on delete restrict;

alter table trace_aggregation_jobs
  add column if not exists project_id uuid not null
    default '00000000-0000-4000-8000-000000000001'
    references projects(id) on delete restrict;

alter table trace_metrics_hourly
  add column if not exists project_id uuid not null
    default '00000000-0000-4000-8000-000000000001'
    references projects(id) on delete restrict;
alter table trace_metrics_hourly
  drop constraint if exists trace_metrics_hourly_pkey;
alter table trace_metrics_hourly
  add primary key (
    project_id, bucket_start, app_name, environment, task_type, model,
    prompt_version, service_version, run_status
  );
create index if not exists trace_metrics_project_filter_idx
  on trace_metrics_hourly (
    project_id, bucket_start, environment, app_name, task_type, model
  );

alter table trace_metric_rollup_jobs
  add column if not exists project_id uuid not null
    default '00000000-0000-4000-8000-000000000001'
    references projects(id) on delete restrict;
alter table trace_metric_rollup_jobs
  drop constraint if exists trace_metric_rollup_jobs_pkey;
alter table trace_metric_rollup_jobs
  add primary key (project_id, bucket_start);
create index if not exists trace_metric_rollup_jobs_project_pending_idx
  on trace_metric_rollup_jobs (project_id, state, requested_at);

alter table datasets
  add column if not exists project_id uuid not null
    default '00000000-0000-4000-8000-000000000001'
    references projects(id) on delete restrict;
drop index if exists datasets_name_unique_idx;
create unique index datasets_name_project_unique_idx
  on datasets (project_id, lower(name));

alter table evaluator_versions
  add column if not exists project_id uuid not null
    default '00000000-0000-4000-8000-000000000001'
    references projects(id) on delete restrict;
alter table evaluator_versions
  drop constraint if exists evaluator_versions_name_version_key;
alter table evaluator_versions
  add constraint evaluator_versions_project_name_version_key
  unique (project_id, name, version);

alter table evaluation_runs
  add column if not exists project_id uuid not null
    default '00000000-0000-4000-8000-000000000001'
    references projects(id) on delete restrict;
alter table evaluation_jobs
  add column if not exists project_id uuid not null
    default '00000000-0000-4000-8000-000000000001'
    references projects(id) on delete restrict;
alter table judge_calls
  add column if not exists project_id uuid not null
    default '00000000-0000-4000-8000-000000000001'
    references projects(id) on delete restrict;

alter table evaluation_automations
  add column if not exists project_id uuid not null
    default '00000000-0000-4000-8000-000000000001'
    references projects(id) on delete restrict;
alter table evaluation_automation_executions
  add column if not exists project_id uuid not null
    default '00000000-0000-4000-8000-000000000001'
    references projects(id) on delete restrict;
alter table evaluation_deep_review_rules
  add column if not exists project_id uuid not null
    default '00000000-0000-4000-8000-000000000001'
    references projects(id) on delete restrict;

alter table prompt_registry_events
  add column if not exists project_id uuid not null
    default '00000000-0000-4000-8000-000000000001'
    references projects(id) on delete restrict;
alter table prompt_registry_events
  drop constraint if exists prompt_registry_events_prompt_version_fkey;
alter table prompt_registry
  add column if not exists project_id uuid not null
    default '00000000-0000-4000-8000-000000000001'
    references projects(id) on delete restrict;
alter table prompt_registry
  drop constraint if exists prompt_registry_pkey;
alter table prompt_registry
  add primary key (project_id, prompt_version);
alter table prompt_registry_events
  add constraint prompt_registry_events_project_prompt_fkey
  foreign key (project_id, prompt_version)
  references prompt_registry(project_id, prompt_version)
  on delete cascade;

create table if not exists project_ingest_tokens (
  id uuid primary key default gen_random_uuid(),
  project_id uuid not null references projects(id) on delete cascade,
  name text not null,
  token_hash text not null unique,
  scopes text[] not null default array['ingest']::text[],
  created_by_subject text not null,
  created_by_name text not null,
  created_at timestamptz not null default now(),
  last_used_at timestamptz,
  revoked_at timestamptz,
  constraint project_ingest_tokens_project_name_unique
    unique (project_id, name),
  constraint project_ingest_tokens_scopes_nonempty
    check (cardinality(scopes) > 0)
);
create index if not exists project_ingest_tokens_project_idx
  on project_ingest_tokens (project_id, created_at desc);

create table if not exists project_capture_policies (
  project_id uuid not null references projects(id) on delete cascade,
  environment text not null check (
    environment in ('prod', 'staging', 'dev', 'test')
  ),
  capture_mode text not null default 'metadata_only'
    check (capture_mode in ('full', 'metadata_only')),
  sample_rate double precision not null default 1
    check (sample_rate >= 0 and sample_rate <= 1),
  version integer not null default 1 check (version > 0),
  updated_by_subject text not null,
  updated_by_name text not null,
  updated_at timestamptz not null default now(),
  primary key (project_id, environment)
);
