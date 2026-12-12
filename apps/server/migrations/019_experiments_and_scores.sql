create table if not exists score_configs (
  id uuid primary key default gen_random_uuid(),
  project_id uuid not null references projects(id) on delete cascade,
  name text not null,
  data_type text not null default 'numeric'
    check (data_type in ('numeric', 'boolean', 'categorical')),
  config jsonb not null default '{}'::jsonb,
  pass_threshold double precision,
  created_by_subject text not null,
  created_by_name text not null,
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now(),
  constraint score_configs_project_name_unique unique (project_id, name),
  constraint score_configs_name_nonempty check (length(trim(name)) > 0)
);

insert into score_configs (
  project_id, name, data_type, config, pass_threshold,
  created_by_subject, created_by_name
)
select distinct
  v.project_id,
  v.name,
  'numeric',
  '{}'::jsonb,
  0.5,
  'system',
  'Legacy evaluator migration'
from evaluator_versions v
on conflict (project_id, name) do nothing;

alter table evaluator_versions
  add column if not exists score_config_id uuid
    references score_configs(id) on delete restrict;

update evaluator_versions v
set score_config_id = s.id
from score_configs s
where v.score_config_id is null
  and s.project_id = v.project_id
  and s.name = v.name;

alter table scores
  add column if not exists data_type text not null default 'numeric'
    check (data_type in ('numeric', 'boolean', 'categorical')),
  add column if not exists score_config_id uuid
    references score_configs(id) on delete restrict;

update scores s
set score_config_id = c.id
from evaluation_cases ec
join evaluation_runs er on er.id = ec.evaluation_run_id
join evaluator_versions v on v.id = er.evaluator_version_id
join score_configs c
  on c.project_id = v.project_id and c.name = v.name
where s.evaluation_run_id = ec.evaluation_run_id
  and s.dataset_item_id = ec.dataset_item_id
  and s.score_config_id is null;

create table if not exists experiments (
  id uuid primary key default gen_random_uuid(),
  project_id uuid not null references projects(id) on delete restrict,
  dataset_revision_id uuid not null
    references dataset_revisions(id) on delete restrict,
  name text not null,
  trace_selector jsonb not null,
  prompt_version text,
  service_version text,
  requested_by_subject text not null,
  requested_by_name text not null,
  created_at timestamptz not null default now(),
  constraint experiments_name_nonempty check (length(trim(name)) > 0)
);
create index if not exists experiments_project_created_idx
  on experiments (project_id, created_at desc, id desc);

create table if not exists experiment_evaluator_versions (
  experiment_id uuid not null
    references experiments(id) on delete cascade,
  evaluator_version_id uuid not null
    references evaluator_versions(id) on delete restrict,
  primary key (experiment_id, evaluator_version_id)
);

alter table evaluation_runs
  add column if not exists experiment_id uuid
    references experiments(id) on delete cascade;
create index if not exists evaluation_runs_experiment_idx
  on evaluation_runs (experiment_id, created_at, id);
