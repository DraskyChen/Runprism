create table if not exists release_reports (
  id uuid primary key default gen_random_uuid(),
  project_id uuid not null references projects(id) on delete cascade,
  title text not null,
  verdict text not null check (verdict in ('passed', 'needs_review', 'blocked')),
  enforcement_mode text not null default 'observe'
    check (enforcement_mode in ('observe', 'enforce')),
  baseline_experiment_id uuid references experiments(id) on delete set null,
  candidate_experiment_id uuid not null references experiments(id) on delete cascade,
  dataset_id uuid references datasets(id) on delete set null,
  dataset_revision_id uuid references dataset_revisions(id) on delete set null,
  source_issue_ids uuid[] not null default '{}',
  git_commit text,
  pull_request_url text,
  policy_snapshot jsonb not null,
  report_payload jsonb not null,
  created_by_subject text not null,
  created_by_name text not null,
  created_at timestamptz not null default now(),
  constraint release_reports_title_nonempty check (length(trim(title)) > 0)
);

create index if not exists release_reports_project_created_idx
  on release_reports (project_id, created_at desc, id desc);

create index if not exists release_reports_candidate_idx
  on release_reports (project_id, candidate_experiment_id, created_at desc);

create index if not exists release_reports_source_issues_idx
  on release_reports using gin (source_issue_ids);
