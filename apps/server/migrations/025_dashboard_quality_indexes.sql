create index if not exists evaluation_executions_quality_trace_idx
  on evaluation_automation_executions (
    project_id, trace_id, trigger_source, status
  )
  where status = 'completed' and passed is not null;
