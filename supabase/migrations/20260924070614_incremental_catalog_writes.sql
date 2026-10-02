create function public.commit_store_delta(expected_revision bigint, changes jsonb, game_upserts jsonb default '[]', game_deletes jsonb default '[]') returns boolean language plpgsql security definer set search_path=public as $$
begin
 if changes ? 'games' then raise exception 'Use explicit game deltas'; end if;
 -- Existing revision lock, validation and all order/payment/chat protections remain.
 if not public.commit_store_state(expected_revision,changes) then return false;end if;
 insert into public.games(id,data) select v->>'id',v from jsonb_array_elements(game_upserts) v
 on conflict(id) do update set data=excluded.data where games.data is distinct from excluded.data;
 delete from public.games where id in (select jsonb_array_elements_text(game_deletes));
 return true;
end $$;
revoke all on function public.commit_store_delta(bigint,jsonb,jsonb,jsonb) from public,anon,authenticated;
grant execute on function public.commit_store_delta(bigint,jsonb,jsonb,jsonb) to service_role;
