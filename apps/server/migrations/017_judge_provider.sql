alter table judge_calls
  drop constraint if exists judge_calls_provider_check;

alter table judge_calls
  add constraint judge_calls_provider_nonempty_check
  check (length(trim(provider)) > 0);
