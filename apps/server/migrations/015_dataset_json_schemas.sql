alter table datasets
  add column if not exists input_schema jsonb,
  add column if not exists expected_output_schema jsonb;
