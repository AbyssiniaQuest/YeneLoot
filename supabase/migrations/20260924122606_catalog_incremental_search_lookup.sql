-- Fetch only the current provider batch instead of hydrating every stored game.
create index games_provider_external_lookup on public.games ((data->>'platformId'), (data->>'externalId'));
create index games_provider_slug_lookup on public.games ((data->>'platformId'), (data->>'slug'));

create function public.lookup_catalog_sync_games(provider_id text, external_ids text[], slugs text[])
returns jsonb language sql stable security invoker set search_path=public as $$
  select coalesce(jsonb_agg(data), '[]'::jsonb)
  from public.games
  where data->>'platformId'=provider_id
    and ((data->>'externalId')=any(external_ids) or (data->>'slug')=any(slugs));
$$;
revoke all on function public.lookup_catalog_sync_games(text,text[],text[]) from public, anon, authenticated;
grant execute on function public.lookup_catalog_sync_games(text,text[],text[]) to service_role;

-- Keep fast prefix search first; invoke the indexed trigram fallback only on a miss.
create index catalog_title_trgm on public.catalog_index using gin (lower(title) extensions.gin_trgm_ops);
alter function public.query_catalog(jsonb) rename to query_catalog_exact;
revoke all on function public.query_catalog_exact(jsonb) from public, anon, authenticated;
grant execute on function public.query_catalog_exact(jsonb) to service_role;

create function public.query_catalog(params jsonb default '{}') returns jsonb
language plpgsql stable set search_path=public,extensions as $$
declare result jsonb; settings jsonb; rules jsonb;
  q text:=lower(trim(left(coalesce(params->>'q',''),100)));
  page_no integer:=greatest(1,least(100000,coalesce((params->>'page')::integer,1)));
  size integer:=12;
begin
  result:=public.query_catalog_exact(params);
  if coalesce((result->>'total')::integer,0)>0 or length(q)<3 then return result;end if;
  select m.settings into settings from public.store_meta m where id=true;
  select coalesce(jsonb_agg(data),'[]') into rules from public.pricing_rules;
  with matched as materialized (
    select c.*,public.catalog_source_price(metadata) source,
      public.catalog_etb_price(metadata,settings,rules) price,
      similarity(lower(c.title),q) score
    from public.catalog_index c
    join public.platforms p on p.id=c.provider_id and (p.data->>'isEnabled')::boolean
    where lower(c.title) % q and c.visible
      and (settings->>'catalogMode'='ALL_IMPORTED' or c.approved)
      and (nullif(params->>'platform','') is null or provider_id=params->>'platform')
      and (nullif(params->>'genre','') is null or genres ? (params->>'genre'))
      and (nullif(params->>'publisher','') is null or publisher=params->>'publisher')
      and (params->>'featured' is distinct from 'true' or (featured and coalesce((metadata->>'featuredStartsAt')::timestamptz,'-infinity')<=now() and coalesce((metadata->>'featuredEndsAt')::timestamptz,'infinity')>now()))
      and (params->>'top' is distinct from 'true' or (metadata->>'isTopSeller')::boolean)
  ), filtered as materialized (
    select * from matched where source>0 and price>0
      and (params->>'discount' is distinct from 'true' or source<(metadata->>'originalUsdPrice')::numeric)
      and (nullif(params->>'min','') is null or price>=(params->>'min')::numeric)
      and (nullif(params->>'max','') is null or price<=(params->>'max')::numeric)
  ), paged as (
    select * from filtered order by
      case when params->>'sort'='price-asc' then price end asc,
      case when params->>'sort'='price-desc' then price end desc,
      case when params->>'sort'='newest' then release_date end desc,
      case when params->>'sort'='alphabetical' then title end asc,
      case when params->>'sort'='discount' then 1-source/(metadata->>'originalUsdPrice')::numeric end desc,
      score desc,featured desc,featured_order,id
    limit size offset (page_no-1)*size
  ) select jsonb_build_object('items',coalesce((select jsonb_agg(metadata) from paged),'[]'),
      'total',(select count(*) from filtered),'page',page_no,
      'pages',ceil((select count(*) from filtered)::numeric/size)) into result;
  return result;
end $$;
revoke all on function public.query_catalog(jsonb) from public, anon, authenticated;
grant execute on function public.query_catalog(jsonb) to service_role;
