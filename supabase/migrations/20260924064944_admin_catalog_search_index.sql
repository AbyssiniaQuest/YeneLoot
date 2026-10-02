create index games_title_lookup on public.games using gin ((data->>'title') extensions.gin_trgm_ops);
