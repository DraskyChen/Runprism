alter table trace_reviews
  add column if not exists score_id uuid
    references scores(id) on delete set null;

create index if not exists scores_calibration_trace_idx
  on scores (trace_id, evaluator_version_id, created_at desc, id desc)
  where source in ('human', 'llm', 'rule');

create index if not exists trace_reviews_score_idx
  on trace_reviews (score_id)
  where score_id is not null;
