-- consume_rate_limit used to delete EVERY expired row of the whole table on each
-- call, i.e. a table-wide delete in front of every rate-limited request. The
-- behaviour a caller sees is unchanged (same name, arguments and result):
--  * an expired counter for the same key starts a fresh window in the upsert
--    itself, so correctness no longer depends on the cleanup;
--  * expired rows of other keys are cleaned up occasionally (about one call in
--    a hundred) and at most 200 rows at a time, skipping rows another call is
--    already deleting.
create index if not exists rate_limits_resets_at_idx on public.rate_limits (resets_at);

create or replace function public.consume_rate_limit(bucket_key text, max_requests integer, window_ms integer)
returns boolean language plpgsql security definer set search_path=public as $$
declare requests integer;
begin
  if random() < 0.01 then
    delete from public.rate_limits where ctid = any(array(
      select ctid from public.rate_limits where resets_at < now() limit 200 for update skip locked
    ));
  end if;
  insert into public.rate_limits(key, count, resets_at)
  values (bucket_key, 1, now() + window_ms * interval '1 millisecond')
  on conflict (key) do update set
    count = case when rate_limits.resets_at < now() then 1 else rate_limits.count + 1 end,
    resets_at = case when rate_limits.resets_at < now()
      then now() + window_ms * interval '1 millisecond' else rate_limits.resets_at end
  returning count into requests;
  return requests <= max_requests;
end $$;
revoke all on function public.consume_rate_limit(text, integer, integer) from public, anon, authenticated;
grant execute on function public.consume_rate_limit(text, integer, integer) to service_role;
