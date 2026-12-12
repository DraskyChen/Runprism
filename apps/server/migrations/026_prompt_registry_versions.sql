alter table prompt_registry
  add column if not exists prompt_snapshot_id uuid
    references prompt_snapshots(id) on delete restrict;

update prompt_registry p
set prompt_snapshot_id = s.id
from prompt_snapshots s
where p.prompt_snapshot_id is null
  and s.project_id = p.project_id
  and s.name = p.name
  and s.content_hash = p.prompt_version;

create index if not exists prompt_registry_project_name_idx
  on prompt_registry (project_id, lower(name), created_at desc);
