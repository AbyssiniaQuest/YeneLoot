-- Daily shop refresh coordination is durable across web/worker restarts.
create table public.shop_refresh_control (
 id boolean primary key default true check(id),
 reset_day date, attempts integer not null default 0,
 next_attempt timestamptz, lease_token uuid, lease_until timestamptz
);
insert into public.shop_refresh_control(id) values(true);
alter table public.shop_refresh_control enable row level security;
revoke all on public.shop_refresh_control from public,anon,authenticated;
grant all on public.shop_refresh_control to service_role;

create function public.claim_shop_refresh(manual boolean default false) returns uuid language plpgsql set search_path=public as $$
declare c public.shop_refresh_control; h jsonb; day_start timestamptz; token uuid;
begin
 day_start:=date_trunc('day',now() at time zone 'UTC') at time zone 'UTC';
 select * into c from public.shop_refresh_control where id for update;
 select shop_health into h from public.store_meta where id;
 if c.lease_until>now() then return null; end if;
 if not manual then
  if now()<day_start+interval '1 minute' then return null; end if;
  if coalesce((h->>'snapshotResetAt')::timestamptz,(h->>'lastUpdated')::timestamptz)>=day_start then return null; end if;
  if c.reset_day=day_start::date and (c.attempts>=6 or c.next_attempt>now()) then return null; end if;
 end if;
 token:=gen_random_uuid();
 update public.shop_refresh_control set reset_day=day_start::date,
 attempts=case when reset_day=day_start::date then attempts+1 else 1 end,
 lease_token=token,lease_until=now()+interval '2 minutes' where id;
 return token;
end $$;

create function public.finish_shop_refresh(token uuid, items jsonb, health jsonb) returns boolean language plpgsql set search_path=public as $$
declare c public.shop_refresh_control;
begin
 select * into c from public.shop_refresh_control where id for update;
 if c.lease_token is distinct from token or c.lease_until<now() then return false; end if;
 perform 1 from public.store_meta where id for update;
 if items is not null then
  if jsonb_array_length(items)=0 then raise exception 'Empty shop snapshot'; end if;
  if health->>'snapshotId' is distinct from (select shop_health->>'snapshotId' from public.store_meta where id) then
  insert into public.shop_items(id,data) select v->>'id',v from jsonb_array_elements(items) v
  on conflict(id) do update set data=excluded.data;
  delete from public.shop_items where id not in (select v->>'id' from jsonb_array_elements(items) v);
  end if;
 end if;
 update public.store_meta set shop_health=shop_health||health,revision=revision+1 where id;
 update public.shop_refresh_control set lease_token=null,lease_until=null,
 next_attempt=now()+make_interval(mins=>least(60,power(2,least(attempts,6))::integer)) where id;
 return true;
end $$;

create index shop_name_search on public.shop_items using gin(lower(data->>'name') extensions.gin_trgm_ops);
create index shop_category_name on public.shop_items((data->>'category'),(data->>'name'),id);
create function public.query_shop(params jsonb default '{}') returns jsonb language sql stable set search_path=public as $$
 with visible as materialized (
 select s.id,s.data from public.shop_items s where (s.data->>'isGiftable')::boolean
 and not exists(select 1 from public.shop_exclusions e where (e.data->>'isActive')::boolean and (
 nullif(e.data->>'externalItemId','')=s.data->>'externalId' or nullif(e.data->>'category','')=s.data->>'category' or nullif(e.data->>'section','')=s.data->>'section'))
 ), filtered as materialized (
 select * from visible where (coalesce(params->>'category','All')='All' or data->>'category'=params->>'category')
 and (coalesce(params->>'q','')='' or lower(data->>'name') like '%'||lower(left(params->>'q',100))||'%')
 ), page as (
 select data from filtered order by data->>'category',data->>'name',id limit 24 offset (greatest(1,least(1000,coalesce((params->>'page')::integer,1)))-1)*24
 ) select jsonb_build_object('items',coalesce((select jsonb_agg(data) from page),'[]'),
 'total',(select count(*) from filtered),'categories',(select coalesce(jsonb_agg(category order by category),'[]') from(select distinct data->>'category' category from visible) c),
 'snapshotId',(select coalesce(shop_health->>'snapshotId',shop_health->>'lastUpdated') from public.store_meta where id))
$$;
-- Public metadata only, including small service-package records.
create or replace function public.read_storefront_state() returns jsonb language plpgsql stable set search_path=public as $$
declare result jsonb; key text; rows jsonb;
begin
 select jsonb_build_object('settings',settings,'shopHealth',shop_health) into result from public.store_meta where id=true;
 foreach key in array array['platforms','pricingRules','proofs','content','contactMethods','packages'] loop
 execute format('select coalesce(jsonb_agg(data),''[]''::jsonb) from public.%I',public.entity_table(key)) into rows;
 result:=result||jsonb_build_object(key,rows);end loop;
 result:=result||jsonb_build_object('requirementConfigs',(select coalesce(jsonb_agg(to_jsonb(r)),'[]') from public.product_requirement_configs r));
 return result;
end $$;
do $$ declare f text;begin
 foreach f in array array['claim_shop_refresh(boolean)','finish_shop_refresh(uuid,jsonb,jsonb)','query_shop(jsonb)'] loop
 execute 'revoke all on function public.'||f||' from public,anon,authenticated';
 execute 'grant execute on function public.'||f||' to service_role';end loop;
end $$;
-- Operational screens need orders/chat, not all 3,031 provider documents.
do $migration$
declare definition text;
begin
 select pg_get_functiondef('public.read_store_state()'::regprocedure) into definition;
 definition:=replace(definition,'FUNCTION public.read_store_state()','FUNCTION public.read_operational_state()');
 definition:=replace(definition,'FROM public.games;', 'FROM public.games g WHERE EXISTS (SELECT 1 FROM public.orders o WHERE o.data->>''productId''=g.id);');
 if position('read_operational_state' in definition)=0 then raise exception 'Unexpected state function definition';end if;
 execute definition;
end $migration$;
revoke all on function public.read_operational_state() from public,anon,authenticated;
grant execute on function public.read_operational_state() to service_role;

create function public.protect_shop_order_snapshot() returns trigger language plpgsql set search_path=public as $$ begin
 if old.data->'shopSnapshotId' is distinct from new.data->'shopSnapshotId' then raise exception 'Shop snapshot is immutable'; end if;return new;end $$;
create trigger immutable_shop_order_snapshot before update on public.orders for each row execute function public.protect_shop_order_snapshot();
revoke all on function public.protect_shop_order_snapshot() from public,anon,authenticated;
