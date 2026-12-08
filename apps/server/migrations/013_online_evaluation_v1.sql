alter table evaluation_automations
  add column if not exists target_type text not null default 'trace'
    check (target_type in ('trace', 'span')),
  add column if not exists span_selector jsonb not null default '{}'::jsonb;

alter table evaluation_automation_executions
  add column if not exists span_id text;

alter table evaluation_automation_executions
  add constraint evaluation_automation_executions_span_fkey
  foreign key (trace_id, span_id)
  references spans(trace_id, span_id) on delete cascade;

create index if not exists evaluation_automation_executions_span_idx
  on evaluation_automation_executions (trace_id, span_id)
  where span_id is not null;
