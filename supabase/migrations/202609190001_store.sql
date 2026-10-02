-- YeneLoot document-per-entity schema. JSONB preserves provider metadata and flexible content.
-- Generated relational columns constrain and index business identifiers. No guest table writes.
create extension if not exists pg_trgm;
create table public.store_meta (id boolean primary key default true check(id), revision bigint not null default 0, settings jsonb not null default '{}', shop_health jsonb not null default '{}');
insert into public.store_meta(id) values (true);
do $$ declare t text; begin
 foreach t in array array['platforms','games','pricing_rules','vbucks_packages','shop_items','shop_exclusions','seller_accounts','payment_methods','contact_methods','orders','refunds','proof_items','content_blocks','staff','audit_logs','source_price_changes','catalog_sync_jobs','gift_fulfillments','order_status_history'] loop
 execute format('create table public.%I (id text primary key, data jsonb not null check (jsonb_typeof(data) = ''object'' and data->>''id'' = id))',t);
 execute format('alter table public.%I enable row level security',t);
 execute format('revoke all on public.%I from anon, authenticated',t);
 execute format('grant select on public.%I to authenticated',t);
 end loop;end $$;
alter table public.store_meta enable row level security;
revoke all on public.store_meta from anon,authenticated;
alter table public.games add column slug text generated always as (data->>'slug') stored unique;
alter table public.games add column external_id text generated always as (data->>'externalId') stored;
create unique index games_platform_external on public.games ((data->>'platformId'),external_id);
create index games_visibility on public.games (((data->>'isVisible')::boolean));
create index games_approval on public.games (((data->>'isApproved')::boolean));
create index games_featured on public.games (((data->>'isFeatured')::boolean));
create index games_search_trgm on public.games using gin ((lower(data->>'title' || ' ' || coalesce(data->>'aliases','') || ' ' || coalesce(data->>'tags','') || ' ' || coalesce(data->>'keywords',''))) gin_trgm_ops);
alter table public.orders add column order_number text generated always as (data->>'orderNumber') stored unique;
alter table public.orders add constraint positive_order_total check ((data->>'etbTotal')::numeric > 0);
create unique index orders_idempotency on public.orders ((data->>'idempotencyKey'));
create index orders_status on public.orders ((data->>'status'));
create index orders_payment on public.orders ((data->>'paymentStatus'));
create index orders_fulfillment on public.orders ((data->>'fulfillmentStatus'));
create index orders_created on public.orders ((data->>'createdAt'));
create index orders_epic_username on public.orders ((lower(data->>'epicUsername')));
create index source_price_changes_review on public.source_price_changes ((data->>'reviewStatus'));
create index refunds_order on public.refunds ((data->>'orderId'));
create index order_history_order on public.order_status_history ((data->>'orderId'));
create unique index staff_email on public.staff ((lower(data->>'email')));
create unique index content_key on public.content_blocks ((data->>'key'));
create function public.staff_role() returns text language sql stable security definer set search_path=public as $$ select data->>'role' from public.staff where id=auth.uid()::text and (data->>'isActive')::boolean=true $$;
revoke all on function public.staff_role() from public;grant execute on function public.staff_role() to authenticated;
create policy staff_self on public.staff for select to authenticated using(id=auth.uid()::text or public.staff_role()='SUPER_ADMIN');
do $$ declare t text; roles text[];begin
 foreach t in array array['platforms','games','pricing_rules','vbucks_packages','shop_items','shop_exclusions','seller_accounts','payment_methods','contact_methods','orders','refunds','proof_items','content_blocks','audit_logs','source_price_changes','catalog_sync_jobs','gift_fulfillments','order_status_history'] loop
 roles:=array['SUPER_ADMIN','ADMIN'];
 if t=any(array['platforms','games','pricing_rules','vbucks_packages','shop_items','shop_exclusions','seller_accounts','source_price_changes','catalog_sync_jobs']) then roles:=roles||array['CATALOG_MANAGER'];end if;
 if t=any(array['orders','refunds','gift_fulfillments','order_status_history','seller_accounts','payment_methods']) then roles:=roles||array['ORDER_MANAGER'];end if;
 if t=any(array['proof_items','content_blocks']) then roles:=roles||array['CONTENT_MANAGER'];end if;
 execute format('create policy staff_read on public.%I for select to authenticated using (public.staff_role() = any(%L::text[]))',t,roles);
 end loop;end $$;
create function public.entity_table(key text) returns text language sql immutable as $$ select case key
 when 'platforms' then 'platforms' when 'games' then 'games' when 'pricingRules' then 'pricing_rules' when 'packages' then 'vbucks_packages' when 'shopItems' then 'shop_items' when 'exclusions' then 'shop_exclusions' when 'sellerAccounts' then 'seller_accounts' when 'paymentMethods' then 'payment_methods' when 'contactMethods' then 'contact_methods' when 'orders' then 'orders' when 'refunds' then 'refunds' when 'proofs' then 'proof_items' when 'content' then 'content_blocks' when 'staff' then 'staff' when 'auditLogs' then 'audit_logs' when 'priceChanges' then 'source_price_changes' when 'syncJobs' then 'catalog_sync_jobs' when 'giftFulfillments' then 'gift_fulfillments' when 'orderHistory' then 'order_status_history' else null end $$;
create function public.read_store_state() returns jsonb language plpgsql security definer set search_path=public as $$
 declare result jsonb; m public.store_meta; key text; rows jsonb;begin
 select * into m from public.store_meta where id=true;
 result:=jsonb_build_object('settings',m.settings,'shopHealth',m.shop_health);
 foreach key in array array['platforms','games','pricingRules','packages','shopItems','exclusions','sellerAccounts','paymentMethods','contactMethods','orders','refunds','proofs','content','staff','auditLogs','priceChanges','syncJobs','giftFulfillments','orderHistory'] loop
 execute format('select coalesce(jsonb_agg(data order by data->>''createdAt'', id),''[]''::jsonb) from public.%I',public.entity_table(key)) into rows;
 result:=result||jsonb_build_object(key,rows);end loop;
 return jsonb_build_object('revision',m.revision,'state',result);end $$;
create function public.commit_store_state(expected_revision bigint, changes jsonb) returns boolean language plpgsql security definer set search_path=public as $$
 declare current_revision bigint; key text; value jsonb; table_name text;begin
 select revision into current_revision from public.store_meta where id=true for update;
 if current_revision<>expected_revision then return false;end if;
 for key,value in select * from jsonb_each(changes) loop
 if key='settings' then update public.store_meta set settings=value where id=true;
 elsif key='shopHealth' then update public.store_meta set shop_health=value where id=true;
 else table_name:=public.entity_table(key);if table_name is null then raise exception 'Unknown entity';end if;
 execute format('insert into public.%I(id,data) select x->>''id'',x from jsonb_array_elements($1) x on conflict(id) do update set data=excluded.data where %I.data is distinct from excluded.data',table_name,table_name) using value;
 execute format('delete from public.%I where id not in (select x->>''id'' from jsonb_array_elements($1) x)',table_name) using value;
 end if;end loop;
 update public.store_meta set revision=revision+1 where id=true;return true;end $$;
create function public.protect_order_snapshot() returns trigger language plpgsql as $$ begin
 if (old.data->'etbTotal',old.data->'sourceUsdSnapshot',old.data->'sourceVbucksSnapshot',old.data->'exchangeRateSnapshot',old.data->'pricingRuleIdSnapshot',old.data->'productTitleSnapshot',old.data->'productId',old.data->'orderNumber') is distinct from (new.data->'etbTotal',new.data->'sourceUsdSnapshot',new.data->'sourceVbucksSnapshot',new.data->'exchangeRateSnapshot',new.data->'pricingRuleIdSnapshot',new.data->'productTitleSnapshot',new.data->'productId',new.data->'orderNumber') then raise exception 'Order pricing snapshots are immutable';end if;return new;end $$;
create trigger immutable_order_snapshot before update on public.orders for each row execute function public.protect_order_snapshot();
create function public.prevent_history_edits() returns trigger language plpgsql as $$ begin raise exception 'History records are append-only';end $$;
create trigger audit_append_only before update or delete on public.audit_logs for each row execute function public.prevent_history_edits();
create trigger history_append_only before update or delete on public.order_status_history for each row execute function public.prevent_history_edits();
create table public.rate_limits(key text primary key,count integer not null,resets_at timestamptz not null);
alter table public.rate_limits enable row level security;
revoke all on public.rate_limits from anon,authenticated;
create function public.consume_rate_limit(bucket_key text,max_requests integer,window_ms integer) returns boolean language plpgsql security definer set search_path=public as $$ declare requests integer;begin
 delete from public.rate_limits where resets_at<now();
 insert into public.rate_limits(key,count,resets_at) values(bucket_key,1,now()+window_ms*interval '1 millisecond') on conflict(key) do update set count=rate_limits.count+1 returning count into requests;
 return requests<=max_requests;end $$;
revoke all on function public.read_store_state(), public.commit_store_state(bigint,jsonb),public.consume_rate_limit(text,integer,integer),public.entity_table(text) from public,anon,authenticated;
grant execute on function public.read_store_state(),public.commit_store_state(bigint,jsonb),public.consume_rate_limit(text,integer,integer),public.entity_table(text) to service_role;
grant all on all tables in schema public to service_role;
insert into storage.buckets(id,name,public,file_size_limit,allowed_mime_types) values('store-assets','store-assets',false,5242880,array['image/webp']) on conflict(id) do nothing;
-- Private Storage bucket; application image route releases only referenced public assets.
-- No anonymous or authenticated direct upload/download policy is granted.
