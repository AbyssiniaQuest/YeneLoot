-- A misspelled first word in a longer title has low whole-title similarity.
-- Index that word separately while keeping the existing full-title match.
create index catalog_title_first_word_trgm on public.catalog_index
using gin (lower(split_part(title,' ',1)) extensions.gin_trgm_ops);

do $$
declare definition text;
begin
  select pg_get_functiondef('public.query_catalog(jsonb)'::regprocedure) into definition;
  if position('where lower(c.title) % q and c.visible' in definition)=0 then
    raise exception 'Catalog search function changed; review the typo fallback before applying';
  end if;
  definition:=replace(definition,
    'where lower(c.title) % q and c.visible',
    'where (lower(c.title) % q or lower(split_part(c.title,'' '',1)) % q) and c.visible');
  execute definition;
end $$;
