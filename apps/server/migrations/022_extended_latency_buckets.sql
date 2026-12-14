alter table trace_metrics_hourly
  add column if not exists latency_le_120000 bigint not null default 0,
  add column if not exists latency_le_300000 bigint not null default 0,
  add column if not exists latency_le_600000 bigint not null default 0,
  add column if not exists latency_le_1800000 bigint not null default 0;
