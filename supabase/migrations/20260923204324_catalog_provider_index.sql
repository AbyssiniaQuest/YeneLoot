-- Small, trigger-maintained search documents. Full descriptions/media stay in games.
create table public.catalog_index (
 id text primary key references public.games(id) on delete cascade,
 provider_id text not null references public.platforms(id),
 title text not null, slug text not null, publisher text not null,
 genres jsonb not null, search_document tsvector not null,
 metadata jsonb not null, visible boolean not null, approved boolean not null,
 featured boolean not null, featured_order integer not null, release_date text not null
);
alter table public.catalog_index enable row level security;
revoke all on public.catalog_index from public, anon, authenticated;
grant all on public.catalog_index to service_role;
create index catalog_provider_visibility on public.catalog_index(provider_id,visible,approved);
create index catalog_search on public.catalog_index using gin(search_document);
create index catalog_genres on public.catalog_index using gin(genres);
create index catalog_publisher on public.catalog_index(publisher);
create index catalog_featured on public.catalog_index(featured desc,featured_order,id) where visible;
create index catalog_title on public.catalog_index(title,id) where visible;
create index catalog_release on public.catalog_index(release_date desc,id) where visible;

create function public.index_catalog_game() returns trigger language plpgsql set search_path=public as $$
begin
 insert into public.catalog_index values (
 new.id,new.data->>'platformId',new.data->>'title',new.data->>'slug',coalesce(new.data->>'publisher',''),
 coalesce(new.data->'genres','[]'),
 to_tsvector('simple',concat_ws(' ',new.data->>'title',new.data->>'aliases',new.data->>'tags',new.data->>'keywords',new.data->>'publisher',new.data->>'genres')),
 new.data - array['description','screenshots','requirements','fulfillmentInstructions','sourceUrl'],
 coalesce((new.data->>'isVisible')::boolean,false) and coalesce((new.data->>'isSupported')::boolean,false) and not coalesce((new.data->>'isBlocked')::boolean,false),
 coalesce((new.data->>'isApproved')::boolean,false),coalesce((new.data->>'isFeatured')::boolean,false),coalesce((new.data->>'featuredOrder')::integer,0),coalesce(new.data->>'releaseDate','')
 ) on conflict(id) do update set provider_id=excluded.provider_id,title=excluded.title,slug=excluded.slug,publisher=excluded.publisher,genres=excluded.genres,search_document=excluded.search_document,metadata=excluded.metadata,visible=excluded.visible,approved=excluded.approved,featured=excluded.featured,featured_order=excluded.featured_order,release_date=excluded.release_date;
 return new;
end $$;
create trigger catalog_game_index after insert or update of data on public.games for each row execute function public.index_catalog_game();
update public.games set data=data;

create function public.catalog_source_price(g jsonb) returns numeric language sql stable set search_path=public as $$
 select case when (g->>'saleUsdPrice')::numeric <= (g->>'originalUsdPrice')::numeric
 and coalesce((g->>'discountStartsAt')::timestamptz,'-infinity') <= now()
 and coalesce((g->>'discountEndsAt')::timestamptz,'infinity') > now()
 then (g->>'saleUsdPrice')::numeric else (g->>'originalUsdPrice')::numeric end
$$;

-- Same precedence, date boundaries, overrides, rounding and clamps as pricing.ts.
create function public.catalog_etb_price(g jsonb, settings jsonb, rules jsonb) returns numeric language plpgsql stable set search_path=public as $$
declare r jsonb; source numeric:=public.catalog_source_price(g); raw numeric; inc numeric; rounded numeric;
begin
 if g->>'manualEtbPrice' is not null then return (g->>'manualEtbPrice')::numeric;end if;
 select value into r from jsonb_array_elements(rules) where
 (value->>'isEnabled')::boolean and coalesce((value->>'validFrom')::timestamptz,'-infinity')<=now() and coalesce((value->>'validUntil')::timestamptz,'infinity')>now()
 and (nullif(value->>'gameId','') is null or value->>'gameId'=g->>'id')
 and (nullif(value->>'platformId','') is null or value->>'platformId'=g->>'platformId')
 and (value->>'minimumUsd' is null or source>=(value->>'minimumUsd')::numeric)
 and (value->>'maximumUsd' is null or source<=(value->>'maximumUsd')::numeric)
 and (value->>'discountRequired' is null or (value->>'discountRequired')::boolean=(source<(g->>'originalUsdPrice')::numeric))
 and (nullif(value->>'publisherFilter','') is null or lower(value->>'publisherFilter')=lower(g->>'publisher'))
 and (nullif(value->>'genreFilter','') is null or exists(select 1 from jsonb_array_elements_text(g->'genres') as genres(genre) where lower(genre)=lower(value->>'genreFilter')))
 order by case when nullif(value->>'gameId','') is not null then 4 when nullif(value->>'platformId','') is not null or value->>'discountRequired' is not null or nullif(value->>'genreFilter','') is not null or nullif(value->>'publisherFilter','') is not null then 3 when value->>'minimumUsd' is not null or value->>'maximumUsd' is not null then 2 else 1 end desc,(value->>'priority')::numeric desc,value->>'id' limit 1;
 if r is null then return null;end if;
 raw:=source*(settings->>'usdToEtbRate')::numeric;
 if r->>'pricingMethod' in ('PERCENTAGE','COMBINED') then raw:=raw*(1+coalesce((r->>'percentageMarkup')::numeric,0)/100);end if;
 if r->>'pricingMethod' in ('MULTIPLIER','COMBINED') then raw:=raw*coalesce((r->>'multiplier')::numeric,1);end if;
 if r->>'pricingMethod' in ('FIXED_ETB_MARKUP','COMBINED') then raw:=raw+coalesce((r->>'fixedEtbMarkup')::numeric,0);end if;
 if r->>'pricingMethod'='FIXED_ETB_PRICE' then raw:=coalesce((r->>'fixedEtbPrice')::numeric,0);end if;
 inc:=(r->>'roundingIncrement')::numeric;
 rounded:=(case r->>'roundingMode' when 'UP' then ceil(raw/inc) when 'DOWN' then floor(raw/inc) else floor(raw/inc+0.5) end)*inc;
 return greatest(coalesce((r->>'minimumFinalEtb')::numeric,0),least(coalesce((r->>'maximumFinalEtb')::numeric,rounded),rounded));
end $$;

create function public.query_catalog(params jsonb default '{}') returns jsonb language plpgsql stable set search_path=public as $$
declare settings jsonb; rules jsonb; result jsonb; page_no integer:=greatest(1,least(100000,coalesce((params->>'page')::integer,1))); size integer:=12; query tsquery;
begin
 select m.settings into settings from public.store_meta m where id=true;
 select coalesce(jsonb_agg(data),'[]') into rules from public.pricing_rules;
 select to_tsquery('simple',string_agg(quote_literal(token)||':*',' & ')) into query from regexp_split_to_table(lower(left(coalesce(params->>'q',''),100)),'[^[:alnum:]]+') token where token<>'';
 with matched as materialized (
 select c.*,public.catalog_source_price(metadata) source,public.catalog_etb_price(metadata,settings,rules) price from public.catalog_index c
 join public.platforms p on p.id=c.provider_id and (p.data->>'isEnabled')::boolean
 where c.visible and (settings->>'catalogMode'='ALL_IMPORTED' or c.approved)
 and (query is null or search_document @@ query)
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
 featured desc,featured_order,id limit size offset (page_no-1)*size
 ) select jsonb_build_object('items',coalesce((select jsonb_agg(metadata) from paged),'[]'),'total',(select count(*) from filtered),'page',page_no,'pages',ceil((select count(*) from filtered)::numeric/size)) into result;
 return result;
end $$;

create function public.catalog_facets() returns jsonb language sql stable set search_path=public as $$
 with visible as (select c.* from public.catalog_index c join public.platforms p on p.id=c.provider_id and (p.data->>'isEnabled')::boolean cross join public.store_meta m where c.visible and (m.settings->>'catalogMode'='ALL_IMPORTED' or c.approved) and public.catalog_source_price(c.metadata)>0)
 select jsonb_build_object('genres',(select coalesce(jsonb_agg(g order by g),'[]') from (select distinct jsonb_array_elements_text(genres) g from visible) x),'publishers',(select coalesce(jsonb_agg(publisher order by publisher),'[]') from (select distinct publisher from visible) x))
$$;

-- Catalog settings do not contain customers, orders, chat, or game documents.
create function public.read_storefront_state() returns jsonb language plpgsql stable set search_path=public as $$
declare result jsonb; key text; rows jsonb;
begin
 select jsonb_build_object('settings',settings,'shopHealth',shop_health) into result from public.store_meta where id=true;
 foreach key in array array['platforms','pricingRules','proofs','content','contactMethods'] loop
 execute format('select coalesce(jsonb_agg(data),''[]''::jsonb) from public.%I',public.entity_table(key)) into rows;
 result:=result||jsonb_build_object(key,rows);end loop;
 result:=result||jsonb_build_object('requirementConfigs',(select coalesce(jsonb_agg(to_jsonb(r)),'[]') from public.product_requirement_configs r));
 return result;
end $$;

update public.platforms set data=data||jsonb_build_object('groupName','PC','adapter',case when upper(data->>'code')='EPIC' then 'epic' else 'manual' end,'priceTtlSeconds',900,'detailTtlSeconds',86400,'sortOrder',0);
insert into public.platforms(id,data)
select id,jsonb_build_object('id',id,'code',code,'name',name,'groupName',grp,'adapter','manual','isEnabled',false,'priceTtlSeconds',900,'detailTtlSeconds',86400,'sortOrder',ord,'createdAt',now(),'updatedAt',now())
from (values ('provider-steam','STEAM','Steam','PC',10),('provider-playstation','PLAYSTATION','PlayStation','PlayStation',20),('provider-xbox','XBOX','Xbox','Xbox',30),('provider-gift-cards','GIFT_CARDS','Gift Cards','Gift Cards',40)) x(id,code,name,grp,ord)
where not exists(select 1 from public.platforms p where p.data->>'code'=x.code) on conflict do nothing;
do $$ declare f text;begin
 foreach f in array array['index_catalog_game()','catalog_source_price(jsonb)','catalog_etb_price(jsonb,jsonb,jsonb)','query_catalog(jsonb)','catalog_facets()','read_storefront_state()'] loop
 execute 'revoke all on function public.'||f||' from public, anon, authenticated';
 execute 'grant execute on function public.'||f||' to service_role';
 end loop;end $$;
