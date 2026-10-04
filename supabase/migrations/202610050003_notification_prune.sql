-- Notifications were only ever added. Keep the table small:
--  * read notifications older than `retain_days` days are removed;
--  * beyond the newest `max_per_user` notifications of a person, older READ ones
--    are removed.
-- Unread notifications are never deleted. At most `batch_size` rows go per call,
-- so one run never holds a long lock; the worker calls it hourly.
create or replace function public.prune_user_notifications(
  retain_days integer default 30,
  max_per_user integer default 500,
  batch_size integer default 5000
) returns integer language plpgsql security definer set search_path=public as $$
declare removed integer;
begin
  with ranked as (
    select id, data,
      row_number() over (
        partition by data->>'audience', data->>'userId'
        order by data->>'createdAt' desc, id desc
      ) as position
    from public.user_notifications
  ), doomed as (
    select id from ranked
    where data->>'readAt' is not null
      and (
        position > max_per_user
        or (data->>'createdAt')::timestamptz < now() - make_interval(days => retain_days)
      )
    limit batch_size
  )
  delete from public.user_notifications where id in (select id from doomed);
  get diagnostics removed = row_count;
  return removed;
end $$;
revoke all on function public.prune_user_notifications(integer,integer,integer) from public, anon, authenticated;
grant execute on function public.prune_user_notifications(integer,integer,integer) to service_role;
