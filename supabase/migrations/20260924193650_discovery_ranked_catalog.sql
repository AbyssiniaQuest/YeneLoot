-- Discovery uses a stable, curated popularity seed. This small expression index
-- matches title variants without scanning or returning the stored catalog.
create function public.discovery_title_key(value text)
returns text language sql immutable parallel safe set search_path=public as $$
  select trim(regexp_replace(lower(coalesce(value, '')), '[^[:alnum:]]+', ' ', 'g'))
$$;

create index catalog_discovery_title_trgm on public.catalog_index
using gin (public.discovery_title_key(title) extensions.gin_trgm_ops)
where visible;

create function public.discovery_ranked_products(ranked_titles text[])
returns jsonb language sql stable set search_path=public as $$
  with seeds as (
    select public.discovery_title_key(title) as title_key, ordinality::integer as popularity_rank
    from unnest(ranked_titles) with ordinality as entries(title, ordinality)
    where ordinality <= 80 and length(title) between 3 and 80
  ), settings_and_rules as (
    select m.settings,
      (select coalesce(jsonb_agg(r.data), '[]'::jsonb) from public.pricing_rules r) as rules
    from public.store_meta m where m.id=true
  ), eligible as (
    select s.popularity_rank, s.title_key, c.id, c.provider_id, c.title,
      c.metadata, c.featured, c.featured_order,
      public.catalog_source_price(c.metadata) as source_price,
      public.catalog_etb_price(c.metadata, config.settings, config.rules) as etb_price
    from seeds s
    join public.catalog_index c
      on public.discovery_title_key(c.title) like '%' || s.title_key || '%'
      and position(' ' || s.title_key || ' ' in
        ' ' || public.discovery_title_key(c.title) || ' ') > 0
    join public.platforms p on p.id=c.provider_id
      and coalesce((p.data->>'isEnabled')::boolean,false)
    cross join settings_and_rules config
    where c.visible
      and (config.settings->>'catalogMode'='ALL_IMPORTED' or c.approved)
  ), priced as (
    select * from eligible where source_price>0 and etb_price>0
  ), provider_choices as (
    select *, row_number() over (
      partition by popularity_rank,provider_id
      order by
        case when public.discovery_title_key(title)=title_key then 0 else 1 end,
        case when coalesce((metadata->>'isTopSeller')::boolean,false) then 0 else 1 end,
        featured_order,id
    ) as provider_choice
    from priced
  ), ranked as (
    select distinct on (id) * from provider_choices
    where provider_choice=1
    order by id,popularity_rank
  ), hero as (
    select * from ranked order by popularity_rank,id limit 4
  ), deals as (
    select * from ranked
    where source_price < (metadata->>'originalUsdPrice')::numeric
    order by case when id in (select id from hero) then 1 else 0 end,
      popularity_rank,id limit 6
  ), favorites as (
    select * from ranked
    order by case when id in (select id from hero union select id from deals)
      then 1 else 0 end,popularity_rank,id limit 6
  )
  select jsonb_build_object(
    'hero',coalesce((select jsonb_agg(metadata order by popularity_rank,id) from hero),'[]'::jsonb),
    'deals',coalesce((select jsonb_agg(metadata order by popularity_rank,id) from deals),'[]'::jsonb),
    'favorites',coalesce((select jsonb_agg(metadata order by popularity_rank,id) from favorites),'[]'::jsonb)
  )
$$;

revoke all on function public.discovery_title_key(text) from public,anon,authenticated;
grant execute on function public.discovery_title_key(text) to service_role;
revoke all on function public.discovery_ranked_products(text[]) from public,anon,authenticated;
grant execute on function public.discovery_ranked_products(text[]) to service_role;
