create table browser_ingest_keys (
  id uuid primary key default gen_random_uuid(),
  project_id uuid not null references projects(id),
  name text not null,
  key_hash text not null unique,
  origins text[] not null check (cardinality(origins) between 1 and 20),
  app_name text not null,
  environment text not null check (environment in ('prod','staging','dev','test')),
  content_enabled boolean not null default false,
  requests_per_minute integer not null default 120 check (requests_per_minute between 1 and 600),
  bytes_per_day bigint not null default 52428800 check (bytes_per_day between 1024 and 1073741824),
  content_bytes_per_day bigint not null default 10485760 check (content_bytes_per_day between 0 and 1073741824),
  expires_at timestamptz not null,
  revoked_at timestamptz,
  created_at timestamptz not null default now(),
  created_by text not null
);
create index browser_ingest_keys_project on browser_ingest_keys(project_id, created_at);
-- Fixed windows persist across instances and restarts. Expired windows are cleaned on quota reservations.
create table browser_ingest_usage (
  identity text not null,
  window_start timestamptz not null,
  requests bigint not null default 0,
  bytes bigint not null default 0,
  content_bytes bigint not null default 0,
  primary key (identity, window_start)
);
alter table trace_ownership add column credential_kind text not null default 'project_token' check (credential_kind in ('project_token','browser'));
alter table trace_ownership add column browser_key_id uuid references browser_ingest_keys(id);
alter table feedback add column credential_kind text not null default 'project_token';
alter table feedback add column browser_key_id uuid references browser_ingest_keys(id);
alter table traces add column usage_missing_count integer not null default 0;
alter table content_objects add column browser_key_id uuid references browser_ingest_keys(id);
