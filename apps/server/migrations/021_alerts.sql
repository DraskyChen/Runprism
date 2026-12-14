create table if not exists alert_rules (
  id uuid primary key default gen_random_uuid(),
  project_id uuid not null references projects(id) on delete cascade,
  name text not null,
  metric text not null,
  comparison text not null,
  threshold double precision not null,
  window_minutes integer not null default 60,
  app_name text,
  environment text,
  task_type text,
  enabled boolean not null default true,
  next_evaluation_at timestamptz not null default now(),
  last_evaluated_at timestamptz,
  last_evaluation_error text,
  created_by_subject text not null,
  created_by_name text not null,
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now(),
  constraint alert_rules_project_name_unique unique (project_id, name),
  constraint alert_rules_metric_check check (
    metric in (
      'failure_rate',
      'p95_latency_ms',
      'cost_micros_per_hour',
      'online_eval_pass_rate'
    )
  ),
  constraint alert_rules_comparison_check check (
    comparison in ('gt', 'gte', 'lt', 'lte')
  ),
  constraint alert_rules_window_check check (
    window_minutes between 5 and 10080
  ),
  constraint alert_rules_name_nonempty check (length(trim(name)) > 0)
);

create index if not exists alert_rules_due_idx
  on alert_rules (next_evaluation_at, project_id)
  where enabled;

create table if not exists alert_notification_configs (
  project_id uuid primary key references projects(id) on delete cascade,
  channel text not null default 'feishu',
  encrypted_config text not null,
  webhook_domain text not null,
  enabled boolean not null default true,
  last_delivery_at timestamptz,
  last_error text,
  last_error_at timestamptz,
  updated_by_subject text not null,
  updated_by_name text not null,
  updated_at timestamptz not null default now(),
  constraint alert_notification_channel_check check (channel = 'feishu')
);

create table if not exists alert_events (
  id uuid primary key default gen_random_uuid(),
  project_id uuid not null references projects(id) on delete cascade,
  rule_id uuid not null references alert_rules(id) on delete cascade,
  state text not null,
  window_start timestamptz not null,
  window_end timestamptz not null,
  observed_value double precision not null,
  threshold double precision not null,
  sample_trace_ids jsonb not null default '[]'::jsonb,
  notification_status text not null default 'pending',
  notification_attempt_count integer not null default 0,
  next_notification_at timestamptz not null default now(),
  last_error text,
  created_at timestamptz not null default now(),
  resolved_at timestamptz,
  notified_at timestamptz,
  constraint alert_events_state_check check (
    state in ('firing', 'resolved')
  ),
  constraint alert_events_notification_status_check check (
    notification_status in ('pending', 'sent', 'failed')
  ),
  constraint alert_events_window_check check (window_end > window_start)
);

create unique index if not exists alert_events_one_firing_per_rule_idx
  on alert_events (rule_id)
  where state = 'firing';

create index if not exists alert_events_project_created_idx
  on alert_events (project_id, created_at desc, id desc);

create index if not exists alert_events_notification_due_idx
  on alert_events (next_notification_at, id)
  where notification_status = 'pending';
