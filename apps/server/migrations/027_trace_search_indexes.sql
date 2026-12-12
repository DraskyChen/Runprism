create extension if not exists pg_trgm;

create index if not exists traces_search_run_name_trgm_idx
  on traces using gin (run_name gin_trgm_ops);
create index if not exists traces_search_trace_id_trgm_idx
  on traces using gin (trace_id gin_trgm_ops);
create index if not exists traces_search_task_type_trgm_idx
  on traces using gin (task_type gin_trgm_ops);
create index if not exists traces_search_model_trgm_idx
  on traces using gin (model gin_trgm_ops);
create index if not exists traces_search_session_id_trgm_idx
  on traces using gin (session_id gin_trgm_ops);
create index if not exists traces_search_app_name_trgm_idx
  on traces using gin (app_name gin_trgm_ops);

create index if not exists spans_root_input_summary_trgm_idx
  on spans using gin (
    (attributes->>'agent.input.summary') gin_trgm_ops
  )
  where parent_span_id is null;
create index if not exists spans_root_output_summary_trgm_idx
  on spans using gin (
    (attributes->>'agent.output.summary') gin_trgm_ops
  )
  where parent_span_id is null;
create index if not exists spans_root_user_id_trgm_idx
  on spans using gin (
    (attributes->>'agent.user.id') gin_trgm_ops
  )
  where parent_span_id is null;
