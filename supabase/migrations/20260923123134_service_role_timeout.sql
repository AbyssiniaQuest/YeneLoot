-- Large but fixed-size catalog snapshots can exceed the default eight-second
-- PostgREST role timeout while order traffic is active. Restrict the longer
-- budget to the service-only state RPCs, not customer-facing SQL generally.
ALTER FUNCTION public.read_store_state() SET statement_timeout = '30s';
ALTER FUNCTION public.commit_store_state(bigint, jsonb) SET statement_timeout = '30s';
