alter table auth_sessions
  add column if not exists avatar_url text;
