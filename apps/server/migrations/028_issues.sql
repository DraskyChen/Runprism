create table if not exists issues (
  id uuid primary key default gen_random_uuid(),
  project_id uuid not null references projects(id) on delete cascade,
  fingerprint text not null,
  rule_version text not null default 'v1',
  signal_source text not null check (
    signal_source in (
      'runtime_failure',
      'evaluation_failed',
      'negative_feedback',
      'review_open',
      'manual'
    )
  ),
  environment text not null default '',
  app_name text not null default '',
  operation_name text not null default '',
  error_type text not null default '',
  error_template text not null default '',
  title text not null,
  status text not null default 'new' check (
    status in (
      'new',
      'investigating',
      'awaiting_verification',
      'verified',
      'reopened',
      'ignored'
    )
  ),
  is_critical boolean not null default false,
  suspected_recurrence boolean not null default false,
  fixed_service_version text,
  verified_at timestamptz,
  verified_report_url text,
  ignored_reason text,
  first_seen_at timestamptz not null,
  last_seen_at timestamptz not null,
  created_by_subject text not null default 'system',
  created_by_name text not null default 'System',
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now(),
  constraint issues_project_env_fingerprint_unique
    unique (project_id, environment, fingerprint),
  constraint issues_title_nonempty check (length(trim(title)) > 0)
);

create index if not exists issues_project_status_idx
  on issues (project_id, status, is_critical desc, last_seen_at desc);

create index if not exists issues_project_scope_idx
  on issues (project_id, environment, app_name, last_seen_at desc);

create table if not exists issue_traces (
  issue_id uuid not null references issues(id) on delete cascade,
  project_id uuid not null references projects(id) on delete cascade,
  trace_id text not null references traces(trace_id) on delete cascade,
  failing_span_id text,
  outcome text not null check (outcome in ('failed', 'recovered')),
  service_version text,
  session_id text,
  trace_started_at timestamptz not null,
  removed_at timestamptz,
  removed_by_subject text,
  removed_by_name text,
  removed_reason text,
  created_at timestamptz not null default now(),
  primary key (issue_id, trace_id)
);

create index if not exists issue_traces_project_issue_active_idx
  on issue_traces (project_id, issue_id, trace_started_at desc)
  where removed_at is null;

create index if not exists issue_traces_trace_idx
  on issue_traces (project_id, trace_id);

create table if not exists issue_events (
  id uuid primary key default gen_random_uuid(),
  issue_id uuid not null references issues(id) on delete cascade,
  project_id uuid not null references projects(id) on delete cascade,
  event_type text not null check (
    event_type in (
      'created',
      'status_changed',
      'critical_toggled',
      'trace_linked',
      'trace_removed',
      'case_linked',
      'reopened',
      'suspected_recurrence',
      'note'
    )
  ),
  from_status text,
  to_status text,
  actor_subject text not null,
  actor_name text not null,
  note text,
  metadata jsonb not null default '{}'::jsonb,
  created_at timestamptz not null default now()
);

create index if not exists issue_events_issue_created_idx
  on issue_events (issue_id, created_at desc, id desc);

create table if not exists issue_dataset_items (
  id uuid primary key default gen_random_uuid(),
  issue_id uuid not null references issues(id) on delete cascade,
  project_id uuid not null references projects(id) on delete cascade,
  dataset_id uuid not null references datasets(id) on delete cascade,
  dataset_revision_id uuid not null
    references dataset_revisions(id) on delete cascade,
  case_id text not null,
  source_trace_id text,
  created_by_subject text not null,
  created_by_name text not null,
  created_at timestamptz not null default now(),
  constraint issue_dataset_items_unique unique (issue_id, dataset_id, case_id)
);

create index if not exists issue_dataset_items_issue_idx
  on issue_dataset_items (project_id, issue_id, created_at desc);

create index if not exists issue_dataset_items_case_idx
  on issue_dataset_items (project_id, dataset_id, case_id);
