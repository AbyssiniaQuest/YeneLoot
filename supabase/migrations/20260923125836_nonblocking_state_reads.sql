-- The read wrappers formerly held a row-level SHARE lock on store_meta while
-- aggregating the full catalog. Concurrent checkout/chat writes then waited for
-- that lock and hit PostgREST's lock timeout. Read without the lock and reject
-- any snapshot whose revision changed during the aggregation.
DO $migration$
DECLARE
  function_name text;
  definition text;
  marker constant text := 'PERFORM id FROM public.store_meta WHERE id=true FOR SHARE;';
BEGIN
  FOREACH function_name IN ARRAY ARRAY[
    'epic_read_store_state',
    'manual_read_store_state',
    'read_store_state'
  ] LOOP
    SELECT pg_get_functiondef(to_regprocedure('public.' || function_name || '()'))
      INTO definition;
    IF definition IS NULL OR position(marker IN definition) = 0 THEN
      RAISE EXCEPTION 'Unexpected definition for %', function_name;
    END IF;
    definition := replace(definition, marker, '');
    IF function_name = 'read_store_state' THEN
      definition := replace(
        definition,
        'RETURN result;',
        'IF (result->>''revision'')::bigint IS DISTINCT FROM (SELECT revision FROM public.store_meta WHERE id=true) THEN RAISE EXCEPTION ''Concurrent state update; retry'' USING ERRCODE = ''40001''; END IF; RETURN result;'
      );
    END IF;
    EXECUTE definition;
  END LOOP;
END
$migration$;
