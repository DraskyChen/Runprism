alter table evaluator_versions
  drop constraint if exists evaluator_versions_kind_check;

alter table evaluator_versions
  add constraint evaluator_versions_kind_check check (
    kind in (
      'exact',
      'contains',
      'regex',
      'json_valid',
      'max_latency_ms',
      'max_cost_micros',
      'max_tool_errors',
      'max_steps',
      'required_tool',
      'forbidden_tool',
      'max_duplicate_tool_calls',
      'llm_judge'
    )
  );
