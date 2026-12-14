create table if not exists prompt_snapshots (
  id uuid primary key default gen_random_uuid(),
  project_id uuid not null references projects(id) on delete cascade,
  name text not null,
  content_hash text not null,
  content text not null,
  created_by_subject text not null,
  created_by_name text not null,
  created_at timestamptz not null default now(),
  constraint prompt_snapshots_project_name_hash_unique
    unique (project_id, name, content_hash),
  constraint prompt_snapshots_name_nonempty check (length(trim(name)) > 0)
);

alter table experiments
  add column if not exists prompt_snapshot_id uuid
    references prompt_snapshots(id) on delete restrict;
create index if not exists prompt_snapshots_project_name_idx
  on prompt_snapshots (project_id, name, created_at desc);
