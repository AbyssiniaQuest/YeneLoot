-- Avoid copying the largest collection through every nested JSONB wrapper.
-- Only the final service RPC returns the complete snapshot.
DO $migration$
DECLARE definition text;
BEGIN
  SELECT pg_get_functiondef('public.legacy_read_store_state()'::regprocedure) INTO definition;
  IF position('''platforms'',''games'',''pricingRules''' IN definition) = 0 THEN
    RAISE EXCEPTION 'Unexpected legacy state reader';
  END IF;
  EXECUTE replace(definition, '''platforms'',''games'',''pricingRules''', '''platforms'',''pricingRules''');
  SELECT pg_get_functiondef('public.read_store_state()'::regprocedure) INTO definition;
  IF position('IF (result->>''revision'')' IN definition) = 0 THEN
    RAISE EXCEPTION 'Missing snapshot revision guard';
  END IF;
  EXECUTE replace(definition, 'IF (result->>''revision'')',
    'SELECT coalesce(jsonb_agg(data ORDER BY data->>''createdAt'',id),''[]''::jsonb) INTO rows FROM public.games; result:=jsonb_set(result,ARRAY[''state'',''games''],rows); IF (result->>''revision'')');
END
$migration$;
